export const homeStyles = { old: 'Новый сайт', new: 'Сайт по брендбуку' } as const;
export type HomeStyle = keyof typeof homeStyles;
export const newHomeStyleClass = 'home-brand-preview';

export function readHomeStyle(value: unknown): HomeStyle {
  return value === 'new' ? 'new' : 'old';
}
