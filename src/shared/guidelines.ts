export const GUIDELINE_KINDS = ['roles', 'tasks', 'reference', 'personas', 'style'] as const;
export type GuidelineKind = (typeof GUIDELINE_KINDS)[number];

export interface GuidelineEntry {
  kind: GuidelineKind;
  name: string;
  title: string;
  /** True when the owner has changed it from the original. */
  edited: boolean;
}

export interface Guideline extends GuidelineEntry {
  /** What the agents get today. */
  text: string;
  /** What shipped with the harness. */
  original: string;
  /** Markers the harness fills in; they must stay in the text. */
  markers: string[];
}
