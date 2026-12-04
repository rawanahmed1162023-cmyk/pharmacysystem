const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pharmacyAPI', {
  getMedicines: (options) =>
    ipcRenderer.invoke('medicines:getAll', options),

  addMedicine: (medicine) =>
    ipcRenderer.invoke('medicines:add', medicine),

  addExpense: (expense) => 
    ipcRenderer.invoke('expenses:add', expense),

  getExpenses: () => 
    ipcRenderer.invoke('expenses:getAll'),

  deleteExpense: (id) => 
    ipcRenderer.invoke('expenses:delete', id),

  updateExpense: (expense) => 
    ipcRenderer.invoke('expenses:update', expense),

  deleteMedicine: (id) =>
    ipcRenderer.invoke('medicines:delete', id),

  setMedicineArchived: (id, archived) =>
    ipcRenderer.invoke('medicines:setArchived', { id, archived }),

  completeSale: (items) =>
    ipcRenderer.invoke('sales:complete', items),

  returnSale: (data) =>
    ipcRenderer.invoke('sales:return', data),

  getSales: () =>
    ipcRenderer.invoke('sales:getAll'),

  getSaleReturnDetails: (saleId) =>
    ipcRenderer.invoke('sales:getReturnDetails', saleId),


  getSaleDetails: (saleId) =>
    ipcRenderer.invoke('sales:getDetails', saleId),

  getProfitReport: (period) =>
    ipcRenderer.invoke('reports:getProfit', period),

  getSuppliers: () => 
    ipcRenderer.invoke('suppliers:getAll'),

 addSupplier: (supplier) =>
   ipcRenderer.invoke('suppliers:add', supplier),

 completePurchase: (purchase) =>
   ipcRenderer.invoke('purchases:complete', purchase),

 getPurchases: () =>
  ipcRenderer.invoke('purchases:getAll'),

 getPurchaseDetails: (purchaseId) =>
  ipcRenderer.invoke('purchases:getDetails', purchaseId),

 returnPurchase: (data) =>
  ipcRenderer.invoke('purchases:return', data),

 getPurchaseReturnDetails: (purchaseId) =>
  ipcRenderer.invoke('purchases:getReturnDetails', purchaseId),

 adjustInventory: (data) =>
  ipcRenderer.invoke('inventory:adjust', data),

 getInventoryCounts: () =>
  ipcRenderer.invoke('inventory:getCounts'),

 getInventoryBatches: () =>
  ipcRenderer.invoke('inventory:getBatches'),

 getTreasurySummary: () =>
  ipcRenderer.invoke('treasury:getSummary'),

 getTreasuryTransactions: (limit) =>
  ipcRenderer.invoke('treasury:getTransactions', limit),

 addManualTreasury: (data) =>
  ipcRenderer.invoke('treasury:addManual', data),

});