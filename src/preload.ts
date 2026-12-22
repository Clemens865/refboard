import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { AppState, Board, DropPayload, RefboardApi } from './types.ts';

const api: RefboardApi = {
  getState: () => ipcRenderer.invoke('get-state'),
  onState: (listener) => void ipcRenderer.on('state', (_e, state: AppState) => listener(state)),
  onExport: (render) =>
    void ipcRenderer.on('export', async (_e, board: Board) =>
      ipcRenderer.send('exported', board.name, await render(board)),
    ),
  createBoard: (name) => ipcRenderer.invoke('create-board', name),
  selectBoard: (name) => ipcRenderer.invoke('select-board', name),
  patchItems: (board, patches) => ipcRenderer.invoke('patch-items', board, patches),
  removeItems: (board, ids) => ipcRenderer.invoke('remove-items', board, ids),
  openItem: (board, id) => ipcRenderer.invoke('open-item', board, id),
  retryItem: (board, id) => ipcRenderer.invoke('retry-item', board, id),
  tidy: (board) => ipcRenderer.invoke('tidy', board),
  undo: () => ipcRenderer.invoke('undo'),
  paste: () => ipcRenderer.invoke('paste'),
  screenshot: () => ipcRenderer.invoke('screenshot'),
  addText: (text) => ipcRenderer.invoke('add-text', text),
  drop: async (files, rest) => {
    const payload: DropPayload = { ...rest, paths: [], blobs: [] };
    for (const file of files) {
      const path = webUtils.getPathForFile(file);
      if (path) payload.paths.push(path);
      else payload.blobs.push({ name: file.name, data: new Uint8Array(await file.arrayBuffer()) });
    }
    return (await ipcRenderer.invoke('drop', payload)) as boolean;
  },
  revealBoard: () => ipcRenderer.invoke('reveal'),
  copyPath: () => ipcRenderer.invoke('copy-path'),
  setPinned: (pinned) => ipcRenderer.invoke('set-pinned', pinned),
  toggleBoard: () => ipcRenderer.invoke('toggle-board'),
  widgetMenu: () => ipcRenderer.invoke('widget-menu'),
  moveWidget: (phase) => ipcRenderer.invoke('move-widget', phase),
};

contextBridge.exposeInMainWorld('refboard', api);
ipcRenderer.on('added', () => window.dispatchEvent(new Event('added')));
ipcRenderer.on('new-board', () => window.dispatchEvent(new Event('new-board')));
ipcRenderer.on('toast', (_e, detail: { title: string; detail: string }) => {
  for (const key of ['title', 'detail'] as const) {
    const element = document.getElementById(key);
    if (element) element.textContent = detail[key];
  }
});
