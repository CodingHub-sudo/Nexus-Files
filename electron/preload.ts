import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  openDirectory: () => ipcRenderer.invoke('dialog:openDirectory'),
  analyze: (request: unknown) => ipcRenderer.invoke('analyze:run', request),
  execute: (request: unknown) => ipcRenderer.invoke('execute:run', request),
  undo: (manifestPath: string) => ipcRenderer.invoke('execute:undo', manifestPath),
  onProgress: (callback: (message: string) => void) => {
    const listener = (_event: unknown, message: string) => callback(message);
    ipcRenderer.on('analyze:progress', listener);
    return () => ipcRenderer.removeListener('analyze:progress', listener);
  },
  onExecuteProgress: (callback: (update: { current: number; total: number; label: string }) => void) => {
    const listener = (_event: unknown, update: { current: number; total: number; label: string }) => callback(update);
    ipcRenderer.on('execute:progress', listener);
    return () => ipcRenderer.removeListener('execute:progress', listener);
  },
});
