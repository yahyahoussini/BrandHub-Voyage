/** One text in the three languages, side by side. */
export type Tri = readonly [fr: string, ar: string, en: string];
export type Texts = Record<string, Tri>;
