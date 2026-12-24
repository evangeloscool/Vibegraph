export function requestsWholePhoto(text: string) {
  return /\b(?:whole|entire|full|overall)\s+(?:photo|picture|image|canvas|scene)\b|\bglobally\b/i.test(text);
}

export type PanelScope = { objectId: string } | 'paint';

export function fitsScope(node: unknown, scope: PanelScope): boolean {
  if (!node || typeof node !== 'object') return false;
  const { typeName, props } = node as { typeName: string; props: Record<string, unknown> };
  if (!props) return false;
  if (typeName === 'Console' || typeName === 'Section') {
    return (
      Array.isArray(props.children) &&
      props.children.length > 0 &&
      props.children.every((child) => fitsScope(child, scope))
    );
  }
  if (typeName === 'ModelAction') return props.provider === 'ideogram-inpaint' || props.provider === 'remove';
  if (scope === 'paint') return typeName === 'MaskTool';
  if (typeName === 'ObjectScope') return props.targetId === scope.objectId;
  if (typeName === 'FilterTool') return props.target === 'object';
  if (typeName === 'ColorSwatchGrid' || typeName === 'ToolCatalog') return props.target === 'object';
  // Ideas change nothing by themselves
  return ['ObjectSlider', 'MaskReviewCard', 'Recommendations'].includes(typeName);
}
