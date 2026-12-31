'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('firstUse',Object.freeze({request:request=>ipcRenderer.invoke('cosmos:first-use',request)}));
