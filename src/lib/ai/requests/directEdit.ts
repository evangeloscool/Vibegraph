/** An edit made straight from a sentence by the image model. */
import { studio } from '../../studio.svelte';
import { executeModelPass } from '../imageModels';
import { inferEditCategory } from './understand';
import { streamSmartFollowUpUI } from './followUp';

/** Makes an edit from a sentence ("add a person walking", "change it to red") and shows controls for it. */
export async function executeDirectEdit(rawInstruction: string) {
  const instruction = rawInstruction.trim();
  if (!instruction) return;

  const selectedObj = studio.selectedObject;
  const { category, color } = inferEditCategory(instruction);

  let enrichedPrompt = instruction;
  if (selectedObj) {
    enrichedPrompt = selectedObj.excludeBox
      ? `Target ONLY the ${selectedObj.label} (keep the excluded inner region and rest of the scene completely unchanged). Edit instruction: ${instruction}`
      : `Focus on ${selectedObj.label} while preserving natural lighting, perspective, and the rest of the scene. Edit instruction: ${instruction}`;
  }

  const editedImageUrl = await executeModelPass({
    provider: 'direct-edit',
    prompt: enrichedPrompt,
    targetObjectId: selectedObj?.id,
  });

  await streamSmartFollowUpUI({
    editSummary: instruction,
    category,
    colorName: color?.name,
    colorHex: color?.hex,
    selectedObj,
    usedLiveAi: true,
    editedImageUrl,
  });
}
