export type ItemKind = 'image' | 'link' | 'note' | 'file';

export interface TextStyle {
  role: string;
  font: string;
  size: string;
  weight: string;
  lineHeight: string;
  letterSpacing: string;
}

/** Real values read from a captured page. */
export interface PageStyle {
  text: TextStyle[];
  backgrounds: string[];
  textColors: string[];
  buttons: string[];
  radii: string[];
  spacing: string[];
}

export interface Item {
  /** Sequence number within the board. Also the filename prefix, e.g. 7 -> 007-stripe-com.png */
  id: number;
  kind: ItemKind;
  /** Images to display, relative to the board folder. Links have one per captured screen. */
  images: string[];
  /** Original file when it is not directly viewable (video, PDF, SVG, ...). */
  original?: string;
  title: string;
  source?: string;
  note?: string;
  style?: PageStyle;
  status?: 'capturing' | 'failed';
  addedAt: string;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
}

export interface Board {
  name: string;
  nextId: number;
  items: Item[];
}

export type ItemPatch = Pick<Item, 'id'> &
  Partial<Pick<Item, 'x' | 'y' | 'w' | 'h' | 'z' | 'note' | 'title'>>;

export interface Point {
  x: number;
  y: number;
}

export interface AppState {
  boards: string[];
  active: string;
  board: Board;
  pinned: boolean;
  /** Whether the canvas window is showing. */
  open: boolean;
}

export interface DropPayload {
  paths: string[];
  blobs: { name: string; data: Uint8Array }[];
  url?: string;
  html?: string;
  text?: string;
  at?: Point;
}

export interface RefboardApi {
  getState(): Promise<AppState>;
  onState(listener: (state: AppState) => void): void;
  onExport(render: (board: Board) => Promise<Uint8Array | null>): void;
  createBoard(name: string): Promise<string | null>;
  selectBoard(name: string): Promise<void>;
  patchItems(board: string, patches: ItemPatch[]): Promise<void>;
  removeItems(board: string, ids: number[]): Promise<void>;
  openItem(board: string, id: number): Promise<void>;
  retryItem(board: string, id: number): Promise<void>;
  tidy(board: string): Promise<void>;
  undo(): Promise<void>;
  paste(): Promise<void>;
  screenshot(): Promise<void>;
  addText(text: string): Promise<void>;
  drop(files: File[], rest: Omit<DropPayload, 'paths' | 'blobs'>): Promise<boolean>;
  revealBoard(): Promise<void>;
  copyPath(): Promise<void>;
  setPinned(pinned: boolean): Promise<void>;
  toggleBoard(): Promise<void>;
  widgetMenu(): Promise<void>;
  moveWidget(phase: 'start' | 'move' | 'end'): Promise<void>;
}
