export function tabPanel(group: string, id: string) {
  return {
    id: `${group}-panel-${id}`,
    role: 'tabpanel',
    'aria-labelledby': `${group}-tab-${id}`,
    tabindex: 0,
  } as const;
}
