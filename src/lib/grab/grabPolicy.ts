/**
 * Magic Grab isn't offered for clothing a person is wearing: the fill would only put
 * other clothing back in its place (it never shows skin or underwear), so the grab
 * wouldn't really take it off. Accessories and shoes are fine.
 */
const WORN_CLOTHING =
  /\b(jeans|trousers?|pants|leggings|tights|skirts?|shorts|dress(es)?|gown|tops?|t-?shirts?|tee|shirts?|blouses?|crop ?top|tank ?top|camisole|bra|bikini|swimsuit|lingerie|underwear|briefs|boxers|sweaters?|jumpers?|hoodies?|cardigans?|jackets?|coats?|blazers?|vests?|overalls|jumpsuits?|bodysuits?|uniforms?|clothing|clothes|outfit|garments?|denim)\b/i;

export function isWornClothing(label: string | null | undefined): boolean {
  return !!label && WORN_CLOTHING.test(label);
}

export const CLOTHING_GRAB_NOTE =
  "Magic Grab isn't available for clothing someone is wearing. Try Lift to layer to copy it, or restyle it instead.";
