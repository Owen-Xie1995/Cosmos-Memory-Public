'use strict';
const { contextBridge, ipcRenderer } = require('electron');
// No generic send/invoke, path, process, filesystem, shell, database or URL API.
contextBridge.exposeInMainWorld('cosmos', Object.freeze({
  userStore:request=>ipcRenderer.invoke('cosmos:user-store',request),
  inspectWriteOutcome:()=>ipcRenderer.invoke('cosmos:inspect-write-outcome'),
  developerDiagnostics:()=>ipcRenderer.invoke('cosmos:developer-diagnostics'),
  clientConnections:request=>ipcRenderer.invoke('cosmos:client-connections',request),
  sharedStore:request=>ipcRenderer.invoke('cosmos:shared-store',request),
  recallProject:request=>ipcRenderer.invoke('cosmos:recall-project',request),
  organizer:request=>ipcRenderer.invoke('cosmos:organizer',request),
  memoryCenterStatus:()=>ipcRenderer.invoke('cosmos:memory-center-status'),
  memoryCenterPreview:request=>ipcRenderer.invoke('cosmos:memory-center-preview',request),
  memoryCenterCommit:request=>ipcRenderer.invoke('cosmos:memory-center-commit',request),
  invalidateImportScope:reason=>reason===undefined?ipcRenderer.invoke('cosmos:invalidate-import-scope'):
    ipcRenderer.invoke('cosmos:invalidate-import-scope',reason),
  pipelinePick:request=>ipcRenderer.invoke('cosmos:pipeline-pick',request),
  pipelineStart:request=>ipcRenderer.invoke('cosmos:pipeline-start',request),
  pipelineControl:request=>ipcRenderer.invoke('cosmos:pipeline-control',request),
  pipelineReorganize:request=>ipcRenderer.invoke('cosmos:pipeline-reorganize',request),
  pipelineStatus:()=>ipcRenderer.invoke('cosmos:pipeline-status'),
  getState: () => ipcRenderer.invoke('cosmos:get-state'),
  backup: () => ipcRenderer.invoke('cosmos:backup'),
  refresh: () => ipcRenderer.invoke('cosmos:refresh'),
  preview: operation => ipcRenderer.invoke('cosmos:preview', operation),
  commit: request => ipcRenderer.invoke('cosmos:commit', request),
  onChanged: callback => {
    if (typeof callback !== 'function') throw new TypeError('Callback required');
    const listener = () => callback(Object.freeze({ code: 'SOURCE_CHANGED' }));
    ipcRenderer.on('cosmos:changed', listener);
    return () => ipcRenderer.removeListener('cosmos:changed', listener);
  },
  cancelPreview: token=>ipcRenderer.invoke('cosmos:cancel-preview',token||null),
  importPick: options => ipcRenderer.invoke('cosmos:import-pick',options||{}),
  importCommit: request => ipcRenderer.invoke('cosmos:import-commit', request),
  autoPick: options => ipcRenderer.invoke('cosmos:auto-pick',options||{}),
  autoEnable: request => ipcRenderer.invoke('cosmos:auto-enable', request),
  autoDisable: () => ipcRenderer.invoke('cosmos:auto-disable'),
  autoStatus: () => ipcRenderer.invoke('cosmos:auto-status'),
  importExistingPreview: request => ipcRenderer.invoke('cosmos:import-existing-preview',request),
  importExistingCommit: request => ipcRenderer.invoke('cosmos:import-existing-commit', request),
}));
