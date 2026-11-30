export type Status = "verified" | "multi" | "single" | "myth" | "debunked";
export type Precision = "exact" | "landmark";

export interface Kind {
  key: string;
  name: string;
  colour: string;
  icon: string;
  group: string;
  pinnable: boolean;
}

export interface Clip {
  youtube: string;
  start?: number;
  title?: string;
  channel?: string;
}

export interface SecretInfo {
  secretId?: string;
  title?: string;
  status?: Status;
  summary?: string;
  how?: string;
  tags?: string[];
  refs?: string[];
  clips?: Clip[];
  related?: string[];
}

export interface Pin extends SecretInfo {
  id: string;
  kind: string;
  origKind?: string;
  x: number;
  y: number;
  name: string;
  type: string;
  desc: string;
  area: string;
  shot: string | null;
  real: string;
  links: string[];
  /** Dataset id this pin came from; null for a pin added here next to a landmark. */
  src: string | null;
  precision?: Precision;
  near?: { id: string; name: string };
  /** The real-life counterpart is a guess that hasn't been confirmed yet. */
  realUnconfirmed?: boolean;
  /** This pin's page on its source site (a link for people, never fetched). */
  page?: string;
  /** The source page has in-game and/or real-life photos. */
  photos?: boolean;
  /** You can go inside this building in the game (gtadb's "enterable" tag). */
  enter?: boolean;
}

export interface Unplaced extends SecretInfo {
  id: string;
}

export interface PinData {
  groups: string[];
  kinds: Kind[];
  pins: Pin[];
  unplaced: Unplaced[];
}

export type Ring = [number, number][];
export type Polygon = Ring[];

export type LabelKind = "region" | "county" | "town" | "district" | "landmark" | "place";
export interface MapLabel {
  name: string;
  x: number;
  y: number;
  kind: LabelKind;
  w: number;
}

export interface WorldData {
  buildings: { rings: Polygon; h: number }[];
  /** Names on the map, biggest first. `w` orders labels of the same kind (bigger is named first). */
  labels: MapLabel[];
}

export interface Dataset {
  id: string;
  name: string;
  author: string;
  repo: string;
  site: string;
  licence: string;
  licenceUrl: string;
  credit: string;
  commit: string;
  changes: string;
  pins: number;
}

export interface Reference {
  id: string;
  title: string;
  publisher: string;
  url: string;
  accessed: string;
  author?: string;
  cited: number;
}

export interface Credits {
  dataPinnedAt: string;
  datasets: Dataset[];
  tiles: Omit<Dataset, "pins"> & { buildings: number };
  references: Reference[];
  sites: { name: string; url: string; licence: string; imported: boolean; note: string }[];
}

export const STATUS_LABEL: Record<Status, string> = {
  verified: "Verified in-game",
  multi: "Multiple sources",
  single: "Single source",
  myth: "Myth or theory",
  debunked: "Debunked",
};
