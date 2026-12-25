import { contextBridge, ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';
import type { VNoteApi } from '../shared/api';
import type { LocalProgressEvent, SttEvent } from '../shared/types';

const api: VNoteApi = {
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    save: (patch) => ipcRenderer.invoke('settings:save', patch),
    test: (req) => ipcRenderer.invoke('settings:test', req)
  },
  stt: {
    start: (req) => ipcRenderer.invoke('stt:start', req),
    audio: (channelId, chunk) => {
      ipcRenderer.send('stt:audio', channelId, chunk);
    },
    flush: () => ipcRenderer.invoke('stt:flush'),
    channel: (channelId, enabled) => ipcRenderer.invoke('stt:channel', channelId, enabled),
    stop: () => ipcRenderer.invoke('stt:stop'),
    onEvent: (callback) => {
      const listener = (_event: IpcRendererEvent, payload: SttEvent) => callback(payload);
      ipcRenderer.on('stt:event', listener);
      return () => {
        ipcRenderer.removeListener('stt:event', listener);
      };
    }
  },
  ai: {
    analyze: (req) => ipcRenderer.invoke('ai:analyze', req),
    assist: (req) => ipcRenderer.invoke('ai:assist', req),
    listModels: (req) => ipcRenderer.invoke('ai:listModels', req),
    copilotStatus: (req) => ipcRenderer.invoke('ai:copilotStatus', req),
    translatorModels: (req) => ipcRenderer.invoke('translator:listModels', req)
  },
  realtime: {
    test: (req) => ipcRenderer.invoke('realtime:test', req)
  },
  system: {
    listAudioApps: () => ipcRenderer.invoke('system:listAudioApps')
  },
  local: {
    check: () => ipcRenderer.invoke('local:check'),
    install: (req) => ipcRenderer.invoke('local:install', req),
    uninstall: (req) => ipcRenderer.invoke('local:uninstall', req),
    cancel: (taskId) => ipcRenderer.invoke('local:install-cancel', taskId),
    ollamaPull: (model) => ipcRenderer.invoke('local:ollamaPull', model),
    onProgress: (callback) => {
      const listener = (_event: IpcRendererEvent, payload: LocalProgressEvent) => callback(payload);
      ipcRenderer.on('local:install-progress', listener);
      return () => {
        ipcRenderer.removeListener('local:install-progress', listener);
      };
    }
  },
  meetings: {
    list: () => ipcRenderer.invoke('meetings:list'),
    save: (snapshot) => ipcRenderer.invoke('meetings:save', snapshot),
    load: (id) => ipcRenderer.invoke('meetings:load', id),
    remove: (id) => ipcRenderer.invoke('meetings:remove', id),
    exportMarkdown: (snapshot) => ipcRenderer.invoke('meetings:export', snapshot)
  },
  app: {
    info: () => ipcRenderer.invoke('app:info'),
    openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
    copyText: (text) => ipcRenderer.invoke('app:copyText', text).then(() => undefined)
  }
};

contextBridge.exposeInMainWorld('vnote', api);
