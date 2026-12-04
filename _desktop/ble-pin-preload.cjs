'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('ELMOS_PAIRING',{submit:pin=>ipcRenderer.send('elmos-ble-pin',pin)});
