const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pharmacyAPI', {
  getMedicines: (options) =>
    ipcRenderer.invoke('medicines:getAll', options),

  addMedicine: (medicine) =>
    ipcRenderer.invoke('medicines:add', medicine),

  updateMedicine: (data) =>
    ipcRenderer.invoke('medicines:update', data),

  importMedicines: (rows) =>
    ipcRenderer.invoke('medicines:import', rows),

  importMedicinesXlsx: (base64) =>
    ipcRenderer.invoke('medicines:importXlsx', base64),

  searchDrugDirectory: (query) =>
    ipcRenderer.invoke('medicines:directorySearch', query),

  importDrugDirectory: (payload) =>
    ipcRenderer.invoke('medicines:directoryImport', payload),

  exportAllData: (format) =>
    ipcRenderer.invoke('data:exportAll', format),

  exportChunked: (format) =>
    ipcRenderer.invoke('export:chunked', format),

  addExpense: (expense) => 
    ipcRenderer.invoke('expenses:add', expense),

  getExpenses: (options) => 
    ipcRenderer.invoke('expenses:getAll', options),

  getExpensesSummary: () =>
    ipcRenderer.invoke('expenses:getSummary'),

  deleteExpense: (id) => 
    ipcRenderer.invoke('expenses:delete', id),

  updateExpense: (expense) => 
    ipcRenderer.invoke('expenses:update', expense),

  deleteMedicine: (id) =>
    ipcRenderer.invoke('medicines:delete', id),

  setMedicineArchived: (id, archived) =>
    ipcRenderer.invoke('medicines:setArchived', { id, archived }),

  completeSale: (payload) =>
    ipcRenderer.invoke('sales:complete', payload),

  returnSale: (data) =>
    ipcRenderer.invoke('sales:return', data),

  previewReturnSale: (data) =>
    ipcRenderer.invoke('sales:returnPreview', data),

  getSales: (options) =>
    ipcRenderer.invoke('sales:getAll', options),

  getSaleById: (saleId) =>
    ipcRenderer.invoke('sales:getById', saleId),
  logSaleReprint: (saleId) =>
    ipcRenderer.invoke('sales:logReprint', saleId),

  logPrintReprint: (kind, id) =>
    ipcRenderer.invoke('print:logReprint', { kind, id }),

  getSaleReturnPrint: (returnId) =>
    ipcRenderer.invoke('sales:getReturnPrint', returnId),

  getSaleReturnDetails: (saleId) =>
    ipcRenderer.invoke('sales:getReturnDetails', saleId),


  getSaleDetails: (saleId) =>
    ipcRenderer.invoke('sales:getDetails', saleId),

  getProfitReport: (period) =>
    ipcRenderer.invoke('reports:getProfit', period),

  getTopMedicines: (period, limit, sort, range) =>
    ipcRenderer.invoke('reports:topMedicines', {
      period, limit, sort,
      from: range && range.from ? range.from : undefined,
      to: range && range.to ? range.to : undefined
    }),

  closeShift: (data) =>
    ipcRenderer.invoke('reports:closeShift', data),

  getShiftClosings: (options) =>
    ipcRenderer.invoke('reports:getShiftClosings', options),

  ownerSettlementPreview: () =>
    ipcRenderer.invoke('reports:ownerSettlementPreview'),

  ownerSettlement: () =>
    ipcRenderer.invoke('reports:ownerSettlement'),

  getHomeSummary: () =>
    ipcRenderer.invoke('reports:getHomeSummary'),

  getMedicineMovement: (medicineId, period) =>
    ipcRenderer.invoke('reports:medicineMovement', { medicineId, period }),

  getShiftSummary: (params) =>
    ipcRenderer.invoke('reports:shiftSummary', params),

  getSuppliers: () => 
    ipcRenderer.invoke('suppliers:getAll'),

 addSupplier: (supplier) =>
   ipcRenderer.invoke('suppliers:add', supplier),

 updateSupplier: (data) =>
   ipcRenderer.invoke('suppliers:update', data),

 getSupplierStatement: (supplierId) =>
   ipcRenderer.invoke('suppliers:getStatement', { supplierId }),

 paySupplier: (data) =>
   ipcRenderer.invoke('suppliers:pay', data),

 completePurchase: (purchase) =>
   ipcRenderer.invoke('purchases:complete', purchase),

 getPurchases: (options) =>
  ipcRenderer.invoke('purchases:getAll', options),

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

 getInventoryBatches: (options) =>
  ipcRenderer.invoke('inventory:getBatches', options),

  getOpenedStock: (options) =>
  ipcRenderer.invoke('inventory:getOpened', options),

 updateBatch: (data) =>
  ipcRenderer.invoke('batches:update', data),

 getTreasurySummary: () =>
  ipcRenderer.invoke('treasury:getSummary'),

 getTreasuryTransactions: (limit) =>
  ipcRenderer.invoke('treasury:getTransactions', limit),

 addManualTreasury: (data) =>
  ipcRenderer.invoke('treasury:addManual', data),

  getCustomers: () =>
  ipcRenderer.invoke('customers:getAll'),

  addCustomer: (data) =>
  ipcRenderer.invoke('customers:add', data),

  updateCustomer: (data) =>
  ipcRenderer.invoke('customers:update', data),

  deleteCustomer: (id) =>
  ipcRenderer.invoke('customers:delete', id),

  getCustomerStatement: (customerId) =>
  ipcRenderer.invoke('customers:getStatement', { customerId }),

  recordCustomerPayment: (data) =>
  ipcRenderer.invoke('customers:recordPayment', data),


  deleteCustomerPayment: (paymentId, reason) =>
  ipcRenderer.invoke('customers:deletePayment', { paymentId, reason }),

  getCustomerRequests: (filters) =>
  ipcRenderer.invoke('requests:list', filters),

  addCustomerRequest: (data) =>
  ipcRenderer.invoke('requests:add', data),

  setCustomerRequestStatus: (data) =>
  ipcRenderer.invoke('requests:setStatus', data),

  deleteCustomerRequest: (id) =>
  ipcRenderer.invoke('requests:delete', id),

  // دفتر ملاحظات الورديات (الإصدار 2.7.0)
  getShiftNotes: (options) =>
  ipcRenderer.invoke('notes:list', options),

  addShiftNote: (data) =>
  ipcRenderer.invoke('notes:add', data),

  setShiftNoteDone: (data) =>
  ipcRenderer.invoke('notes:setDone', data),

  deleteShiftNote: (id) =>
  ipcRenderer.invoke('notes:delete', id),

  // إبلاغ العملية الرئيسية بعدد أصناف سلة البيع المفتوحة
  // (الإصدار 2.7.0) حتى يعرف تأكيد الخروج حالة السلة.
  reportCartState: (count) =>
  ipcRenderer.send('app:cartState', count),

 getAuthStatus: () =>
  ipcRenderer.invoke('auth:status'),

 getMode: () =>
  ipcRenderer.invoke('app:getMode'),

 enterTraining: () =>
  ipcRenderer.invoke('training:enter'),

 exitTraining: () =>
  ipcRenderer.invoke('training:exit'),

 getLicenseStatus: () =>
  ipcRenderer.invoke('license:getStatus'),

 activateLicense: (key) =>
  ipcRenderer.invoke('license:activate', { key }),

 getCurrentUser: () =>
  ipcRenderer.invoke('auth:getCurrentUser'),

 setupOwner: (data) =>
  ipcRenderer.invoke('auth:setupOwner', data),

 login: (data) =>
  ipcRenderer.invoke('auth:login', data),

 logout: () =>
  ipcRenderer.invoke('auth:logout'),

 changePassword: (data) =>
  ipcRenderer.invoke('auth:changePassword', data),

 recoverOwnerPassword: (data) =>
  ipcRenderer.invoke('auth:recoverOwnerPassword', data),

 getSecurityQuestion: () =>
  ipcRenderer.invoke('auth:getSecurityQuestion'),

 recoverWithSecurityAnswer: (data) =>
  ipcRenderer.invoke('auth:recoverWithSecurityAnswer', data),

 getSecurityQuestionStatus: () =>
  ipcRenderer.invoke('auth:getSecurityQuestionStatus'),

 setSecurityQuestion: (data) =>
  ipcRenderer.invoke('auth:setSecurityQuestion', data),

 listUsers: () =>
  ipcRenderer.invoke('users:list'),

 createUser: (data) =>
  ipcRenderer.invoke('users:create', data),

 setUserActive: (data) =>
  ipcRenderer.invoke('users:setActive', data),

 resetUserPassword: (data) =>
  ipcRenderer.invoke('users:resetPassword', data),

 updateUser: (data) =>
  ipcRenderer.invoke('users:update', data),

 setUserPermissions: (data) =>
  ipcRenderer.invoke('users:setPermissions', data),

 getAuditLog: (options) =>
  ipcRenderer.invoke('audit:getLog', options),

 getAuditFilterOptions: () =>
  ipcRenderer.invoke('audit:filterOptions'),

 createManualBackup: () =>
  ipcRenderer.invoke('backup:createManual'),

 restoreBackup: () =>
  ipcRenderer.invoke('backup:restore'),

 listAutoBackups: () =>
  ipcRenderer.invoke('backup:listAuto'),

 getBackupStatus: () =>
  ipcRenderer.invoke('backup:getStatus'),

 openBackupsFolder: () =>
  ipcRenderer.invoke('backup:openFolder'),

 getGuideStatus: () =>
  ipcRenderer.invoke('guide:getStatus'),

 logOverride: (data) =>
  ipcRenderer.invoke('audit:logOverride', data),

 getSettings: () =>
  ipcRenderer.invoke('settings:getAll'),

 updateSettings: (settings) =>
  ipcRenderer.invoke('settings:update', settings),

 listPrinters: () =>
  ipcRenderer.invoke('printers:list'),

 printDirect: (deviceName, heightMicrons) =>
  ipcRenderer.invoke('print:direct', { deviceName, heightMicrons }),

});