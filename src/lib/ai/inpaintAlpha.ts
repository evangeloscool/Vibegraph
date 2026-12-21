export function inpaintAlpha(data: Uint8ClampedArray) {
  let nonempty = false;
  for (let i = 0; i < data.length; i += 4) {
    data[i + 3] = (data[i] * data[i + 3]) / 255;
    nonempty ||= data[i + 3] > 0;
    data[i] = data[i + 1] = data[i + 2] = 255;
  }
  if (!nonempty) throw new Error('Empty inpaint mask');
}
