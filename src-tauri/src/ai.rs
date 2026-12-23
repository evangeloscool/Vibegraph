//! Requests to AI providers. They go through here so the browser's cross-origin rules don't apply.

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use futures_util::StreamExt;
use reqwest::multipart;
use serde::{Deserialize, Serialize};
use std::env;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvConfig {
    pub has_gemini_key: bool,
    pub has_ideogram_key: bool,
    pub has_llm_key: bool,
    pub llm_base_url: String,
    pub llm_model: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenUIStreamRequest {
    #[serde(default)]
    pub is_locator: bool,
    #[serde(default)]
    pub is_mask_review: bool,
    /// How long a Gemini model may think: "low" (default) or "medium".
    pub effort: Option<String>,
    pub system_prompt: String,
    pub user_prompt: String,
    pub image_data_url: Option<String>,
    pub audit_image_data_url: Option<String>,
    /// How closely the model looks at the first picture: "low" (default) or "high".
    pub image_detail: Option<String>,
    pub api_key: Option<String>,
    pub base_url: Option<String>,
    pub model: Option<String>,
    /// When set, chunks go to "openui:chunk:<id>" so overlapping streams never mix.
    pub stream_id: Option<u64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeogramRequest {
    /// "replace-background" | "remix" | "inpaint"
    pub action: String,
    pub prompt: String,
    pub image_base64: String,
    pub mask_base64: Option<String>,
    pub image_weight: Option<u32>,
    pub rendering_speed: Option<String>,
    pub api_key: Option<String>,
    pub model: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeminiImageEditRequest {
    /// "replace-background" | "remix" | "inpaint" | "typography" | "relight"
    pub action: String,
    pub prompt: String,
    pub image_base64: String,
    pub mask_base64: Option<String>,
    pub api_key: Option<String>,
    pub model: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeogramResponse {
    pub image_data_url: String,
    pub provider_note: String,
}

/// A .env file is read only while developing. The installed app never takes keys from whatever
/// folder it happens to be started in.
fn load_dev_env() {
    #[cfg(debug_assertions)]
    let _ = dotenvy::dotenv();
}

#[tauri::command]
pub fn get_env_config() -> EnvConfig {
    load_dev_env();
    EnvConfig {
        has_gemini_key: env::var("GEMINI_API_KEY")
            .map(|v| !v.trim().is_empty())
            .unwrap_or(false),
        has_ideogram_key: env::var("IDEOGRAM_API_KEY")
            .map(|v| !v.trim().is_empty())
            .unwrap_or(false),
        has_llm_key: env::var("LLM_API_KEY").map(|v| !v.trim().is_empty()).unwrap_or(false),
        llm_base_url: env::var("LLM_BASE_URL")
            .unwrap_or_else(|_| "https://generativelanguage.googleapis.com/v1beta/openai".to_string()),
        llm_model: env::var("LLM_MODEL").unwrap_or_else(|_| "gemini-3.8-flash".to_string()),
    }
}

fn resolve_key(override_key: Option<String>, env_name: &str) -> Result<String, String> {
    if let Some(k) = override_key {
        let trimmed = k.trim().to_string();
        if !trimmed.is_empty() {
            return Ok(trimmed);
        }
    }
    load_dev_env();
    env::var(env_name)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| format!("Missing {} — add it in Studio Settings or .env", env_name))
}

#[tauri::command]
pub async fn stream_openui_panel(app: AppHandle, req: OpenUIStreamRequest) -> Result<String, String> {
    let req_stream_id = req.stream_id;
    load_dev_env();
    let base_url = req
        .base_url
        .filter(|s| !s.trim().is_empty())
        .or_else(|| env::var("LLM_BASE_URL").ok())
        .unwrap_or_else(|| "https://generativelanguage.googleapis.com/v1beta/openai".to_string());
    // Never forward an environment credential to a different provider.
    let api_key = if base_url.trim_end_matches('/') == "https://generativelanguage.googleapis.com/v1beta/openai" {
        resolve_key(req.api_key, "GEMINI_API_KEY")?
    } else if env::var("LLM_BASE_URL")
        .ok()
        .is_some_and(|url| url.trim_end_matches('/') == base_url.trim_end_matches('/'))
    {
        resolve_key(req.api_key, "LLM_API_KEY")?
    } else {
        req.api_key
            .filter(|key| !key.trim().is_empty())
            .ok_or_else(|| "Enter a main API key for this endpoint".to_string())?
    };
    let model = req
        .model
        .filter(|s| !s.trim().is_empty())
        .or_else(|| env::var("LLM_MODEL").ok())
        .unwrap_or_else(|| "gemini-3.8-flash".to_string());

    let endpoint = format!("{}/chat/completions", base_url.trim_end_matches('/'));

    let detail = if req.is_locator || req.is_mask_review || req.image_detail.as_deref() == Some("high") {
        "high"
    } else {
        "low"
    };
    let user_content = if let Some(img_url) = req.image_data_url {
        let mut parts = vec![
            serde_json::json!({ "type": "text", "text": req.user_prompt }),
            serde_json::json!({ "type": "image_url", "image_url": { "url": img_url, "detail": detail } }),
        ];
        if let Some(audit) = req.audit_image_data_url {
            parts.push(serde_json::json!({
                "type": "image_url", "image_url": { "url": audit, "detail": "high" }
            }));
        }
        serde_json::Value::Array(parts)
    } else {
        serde_json::json!(req.user_prompt)
    };

    let mut payload = serde_json::json!({
        "model": model,
        "stream": true,
        "temperature": 0.2,
        "messages": [
            { "role": "system", "content": req.system_prompt },
            { "role": "user", "content": user_content }
        ]
    });

    if matches!(model.as_str(), "gpt-6-luna" | "openai/gpt-6-luna") {
        if let Some(fields) = payload.as_object_mut() {
            fields.remove("temperature");
        }
        payload["reasoning_effort"] = serde_json::json!("none");
    }

    // Left to itself a Gemini model thinks at length before every small step
    if endpoint.contains("generativelanguage.googleapis.com") {
        let effort = if req.effort.as_deref() == Some("medium") {
            "medium"
        } else {
            "low"
        };
        payload["reasoning_effort"] = serde_json::json!(effort);
    }

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(if req.is_mask_review {
            20
        } else if req.is_locator {
            35
        } else {
            45
        }))
        .build()
        .map_err(|e| format!("Failed creating HTTP client: {}", e))?;
    let res = loop {
        let res = client
            .post(&endpoint)
            .bearer_auth(&api_key)
            .json(&payload)
            .send()
            .await
            .map_err(|e| {
                if e.is_timeout() {
                    "Vision request timed out".to_string()
                } else {
                    format!("Network error calling LLM: {}", e)
                }
            })?;
        if res.status().is_success() {
            break res;
        }
        let status = res.status();
        let body = res.text().await.unwrap_or_default();
        // Models without a thinking setting refuse it: ask again without
        let refused = status.as_u16() == 400 && payload.get("reasoning_effort").is_some();
        if !refused {
            return Err(format!("LLM API error ({}): {}", status, body));
        }
        if let Some(fields) = payload.as_object_mut() {
            fields.remove("reasoning_effort");
        }
    };

    let mut full_text = String::new();
    // Bytes, not text: a letter (Greek, emoji) can be split between two chunks
    let mut buffer: Vec<u8> = Vec::new();
    let mut stream = res.bytes_stream();

    while let Some(chunk_res) = stream.next().await {
        let chunk = chunk_res.map_err(|e| {
            if e.is_timeout() {
                "Vision response timed out".to_string()
            } else {
                format!("Stream read error: {}", e)
            }
        })?;
        buffer.extend_from_slice(&chunk);

        while let Some(nl_pos) = buffer.iter().position(|b| *b == b'\n') {
            let line = String::from_utf8_lossy(&buffer[..nl_pos]).trim().to_string();
            buffer.drain(..=nl_pos);

            if !line.starts_with("data:") {
                continue;
            }
            let data = line.trim_start_matches("data:").trim();
            if data == "[DONE]" {
                let _ = app.emit("openui:done", &full_text);
                return Ok(full_text);
            }

            if let Ok(json) = serde_json::from_str::<serde_json::Value>(data) {
                if let Some(delta) = json.pointer("/choices/0/delta/content").and_then(|v| v.as_str()) {
                    full_text.push_str(delta);
                    let _ = match req_stream_id {
                        Some(id) => app.emit(&format!("openui:chunk:{id}"), delta),
                        None => app.emit("openui:chunk", delta),
                    };
                }
            }
        }
    }

    let _ = app.emit("openui:done", &full_text);
    Ok(full_text)
}

fn strip_data_url_prefix(input: &str) -> &str {
    match input.find("base64,") {
        Some(idx) => &input[idx + 7..],
        None => input,
    }
}

#[tauri::command]
pub async fn ideogram_edit(req: IdeogramRequest) -> Result<IdeogramResponse, String> {
    let api_key = resolve_key(req.api_key, "IDEOGRAM_API_KEY")?;
    let model = req.model.unwrap_or_else(|| "ideogram-3".to_string());
    let action_path = match req.action.as_str() {
        "replace-background" => "replace-background",
        "remix" => "remix",
        "inpaint" => "inpaint",
        other => return Err(format!("Unsupported Ideogram action: {}", other)),
    };

    let image_bytes = BASE64
        .decode(strip_data_url_prefix(&req.image_base64))
        .map_err(|e| format!("Invalid source image base64: {}", e))?;

    let mut form = multipart::Form::new()
        .part(
            "image",
            multipart::Part::bytes(image_bytes)
                .file_name("source.png")
                .mime_str("image/png")
                .map_err(|e| e.to_string())?,
        )
        .text("prompt", req.prompt.clone());

    if let Some(speed) = req.rendering_speed {
        if !speed.trim().is_empty() {
            form = form.text("rendering_speed", speed);
        }
    }

    if let Some(weight) = req.image_weight {
        if action_path == "remix" {
            form = form.text("image_weight", weight.clamp(1, 100).to_string());
        }
    }

    if let Some(mask_b64) = req.mask_base64 {
        if action_path == "inpaint" {
            let mask_bytes = BASE64
                .decode(strip_data_url_prefix(&mask_b64))
                .map_err(|e| format!("Invalid mask base64: {}", e))?;
            form = form.part(
                "mask",
                multipart::Part::bytes(mask_bytes)
                    .file_name("mask.png")
                    .mime_str("image/png")
                    .map_err(|e| e.to_string())?,
            );
        }
    }

    let endpoint = format!("https://api.ideogram.ai/v2/image/{}/{}", action_path, model);

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(45))
        .build()
        .map_err(|e| format!("Failed creating HTTP client: {}", e))?;
    let res = client
        .post(&endpoint)
        .header("Api-Key", &api_key)
        .multipart(form)
        .send()
        .await
        .map_err(|e| format!("Ideogram request failed: {}", e))?;

    if !res.status().is_success() {
        let status = res.status();
        let body = res.text().await.unwrap_or_default();
        return Err(format!("Ideogram API error ({}): {}", status, body));
    }

    let mut json: serde_json::Value = res
        .json()
        .await
        .map_err(|e| format!("Invalid Ideogram JSON response: {}", e))?;

    // If Ideogram v2 returns an async generation_id, poll until ready
    if let Some(gen_id) = json.get("generation_id").and_then(|v| v.as_str()) {
        let poll_url = format!("https://api.ideogram.ai/v2/generations/{}", gen_id);
        for _ in 0..45 {
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
            let poll_res = client
                .get(&poll_url)
                .header("Api-Key", &api_key)
                .send()
                .await
                .map_err(|e| format!("Ideogram poll failed: {}", e))?;
            if poll_res.status().is_success() {
                let poll_json: serde_json::Value =
                    poll_res.json().await.map_err(|e| format!("Invalid poll JSON: {}", e))?;
                let status = poll_json.get("status").and_then(|v| v.as_str()).unwrap_or("");
                if status.eq_ignore_ascii_case("completed")
                    || poll_json.pointer("/data/0/url").is_some()
                    || poll_json.pointer("/images/0/url").is_some()
                {
                    json = poll_json;
                    break;
                }
                if status.eq_ignore_ascii_case("failed") {
                    return Err(format!("Ideogram generation failed: {}", poll_json));
                }
            }
        }
    }

    let result_url = json
        .pointer("/data/0/url")
        .or_else(|| json.pointer("/images/0/url"))
        .or_else(|| json.get("url"))
        .and_then(|v| v.as_str())
        .ok_or_else(|| format!("No image URL returned by Ideogram: {}", json))?;

    let img_res = client
        .get(result_url)
        .send()
        .await
        .map_err(|e| format!("Failed downloading Ideogram result: {}", e))?;
    let content_type = img_res
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("image/png")
        .to_string();
    let img_bytes = img_res
        .bytes()
        .await
        .map_err(|e| format!("Failed reading Ideogram image bytes: {}", e))?;

    let data_url = format!("data:{};base64,{}", content_type, BASE64.encode(&img_bytes));

    Ok(IdeogramResponse {
        image_data_url: data_url,
        provider_note: format!("Ideogram {} ({})", model, action_path),
    })
}

#[tauri::command]
pub async fn gemini_image_edit(req: GeminiImageEditRequest) -> Result<IdeogramResponse, String> {
    let api_key = resolve_key(req.api_key, "GEMINI_API_KEY")?;
    let model = req
        .model
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "gemini-3.1-flash-image".to_string());

    let source_b64 = strip_data_url_prefix(&req.image_base64).to_string();

    let mut parts: Vec<serde_json::Value> = Vec::new();
    // "raw": the caller wrote the full instruction (used by Magic Grab)
    let instruction = if req.action == "raw" {
        req.prompt.clone()
    } else if req.action == "inpaint" && req.mask_base64.is_some() {
        format!(
            "STRICT MASKED IN-PLACE EDIT. Modify ONLY the white region of the second mask image while keeping every pixel in the black region 100% identical to the first image (same art style, same camera angle, same background). Match the exact art style, linework, lighting, and perspective of the original image. Edit: {}",
            req.prompt
        )
    } else if req.action == "replace-background" {
        format!(
            "Keep the foreground subject's exact art style, pose, edges, and identity identical, and replace only the background with: {}, matching the original image's exact art style and camera perspective.",
            req.prompt
        )
    } else {
        format!(
            "STRICT IN-PLACE IMAGE EDIT — PRESERVE ORIGINAL EXACTLY. Keep 100% of the original image's exact art style (anime, manga, cel-shaded illustration, painting, or photo), exact camera tilt / Dutch angle, exact framing, exact background architecture, walls, floor, lighting, and unchanged regions identical. Do NOT straighten the camera angle, do NOT change the art style, and do NOT redraw or replace the background. Apply ONLY this requested edit blended seamlessly into the original image's exact perspective, lighting, and art style: {}",
            req.prompt
        )
    };

    parts.push(serde_json::json!({ "text": instruction }));
    parts.push(serde_json::json!({
        "inlineData": {
            "mimeType": "image/png",
            "data": source_b64
        }
    }));

    if let Some(mask_b64) = req.mask_base64 {
        if req.action == "inpaint" || req.action == "raw" {
            parts.push(serde_json::json!({
                "inlineData": {
                    "mimeType": "image/png",
                    "data": strip_data_url_prefix(&mask_b64)
                }
            }));
        }
    }

    let endpoint = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent",
        model.trim()
    );

    let payload = serde_json::json!({
        "contents": [{ "parts": parts }],
        "generationConfig": {
            "responseModalities": ["IMAGE", "TEXT"],
            "temperature": 0.4
        }
    });

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(45))
        .build()
        .map_err(|e| format!("Failed creating HTTP client: {}", e))?;
    let res = client
        .post(&endpoint)
        .header("x-goog-api-key", &api_key)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Gemini Nano Banana request failed: {}", e))?;

    if !res.status().is_success() {
        let status = res.status();
        let body = res.text().await.unwrap_or_default();
        return Err(format!("Gemini API error ({}): {}", status, body));
    }

    let json: serde_json::Value = res
        .json()
        .await
        .map_err(|e| format!("Invalid Gemini JSON response: {}", e))?;

    let cand_parts = json
        .pointer("/candidates/0/content/parts")
        .and_then(|v| v.as_array())
        .ok_or_else(|| format!("No candidate parts returned by Gemini: {}", json))?;

    for part in cand_parts {
        let inline = part.get("inlineData").or_else(|| part.get("inline_data"));
        if let Some(obj) = inline {
            if let Some(data) = obj.get("data").and_then(|v| v.as_str()) {
                let mime = obj
                    .get("mimeType")
                    .or_else(|| obj.get("mime_type"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("image/png");
                return Ok(IdeogramResponse {
                    image_data_url: format!("data:{};base64,{}", mime, data),
                    provider_note: format!("Nano Banana ({})", model),
                });
            }
        }
    }

    let fallback_text = cand_parts
        .iter()
        .filter_map(|p| p.get("text").and_then(|v| v.as_str()))
        .collect::<Vec<_>>()
        .join(" ");
    Err(format!(
        "Gemini returned no image output{}",
        if fallback_text.is_empty() {
            String::new()
        } else {
            format!(": {}", fallback_text)
        }
    ))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeminiLabelRequest {
    pub image_base64: String,
    pub api_key: Option<String>,
    pub model: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeminiLabelResponse {
    pub label: String,
    pub category: String,
    /// True when the outlined thing is clothing a person is wearing on their body.
    pub worn: Option<bool>,
}

#[tauri::command]
pub async fn gemini_label_object(req: GeminiLabelRequest) -> Result<GeminiLabelResponse, String> {
    load_dev_env();
    let api_key = req
        .api_key
        .filter(|s| !s.trim().is_empty())
        .or_else(|| env::var("GEMINI_API_KEY").ok())
        .ok_or_else(|| "Missing Gemini API key".to_string())?;

    let model = req
        .model
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "gemini-3.8-flash".to_string());

    let raw_b64 = req
        .image_base64
        .split_once("base64,")
        .map(|(_, b)| b)
        .unwrap_or(&req.image_base64)
        .to_string();

    let prompt = "The magenta outline highlights one selected part or object in this photo. Return ONLY strict JSON: {\"label\":\"1-3 word name\",\"category\":\"subject|part|person|background|sky|surface|distraction\",\"worn\":true|false}. worn = true only if it is clothing a person is wearing on their body (trousers, jeans, skirt, top, shirt, dress, jacket, underwear, swimwear...), false for accessories (headphones, hat, glasses, bag, jewellery), shoes and everything else. Example: {\"label\":\"Pinstriped Jacket\",\"category\":\"part\",\"worn\":true}.";

    let endpoint = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent",
        model
    );
    let body = serde_json::json!({
        "contents": [{
            "parts": [
                { "inlineData": { "mimeType": "image/jpeg", "data": raw_b64 } },
                { "text": prompt }
            ]
        }],
        "generationConfig": {
            "temperature": 0.1,
            "maxOutputTokens": 1024,
            "responseMimeType": "application/json"
        }
    });

    let client = reqwest::Client::new();
    let res = client
        .post(&endpoint)
        .header("x-goog-api-key", api_key)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Gemini label request failed: {}", e))?;

    if !res.status().is_success() {
        return Err(format!("Gemini label HTTP {}", res.status()));
    }
    let val: serde_json::Value = res
        .json()
        .await
        .map_err(|e| format!("Invalid Gemini label JSON: {}", e))?;

    let text = val
        .pointer("/candidates/0/content/parts/0/text")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let start = text.find('{').unwrap_or(0);
    let end = text.rfind('}').map(|i| i + 1).unwrap_or(text.len());
    let parsed: serde_json::Value =
        serde_json::from_str(&text[start..end]).map_err(|e| format!("Label parse error: {}", e))?;

    let label = parsed
        .get("label")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Empty label".to_string())?;
    let category = parsed
        .get("category")
        .and_then(|v| v.as_str())
        .unwrap_or("subject")
        .trim()
        .to_lowercase();

    let worn = parsed.get("worn").and_then(|v| v.as_bool());

    Ok(GeminiLabelResponse { label, category, worn })
}
