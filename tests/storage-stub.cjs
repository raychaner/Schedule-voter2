const values = new Map()
const storageWx = {
  getStorageInfoSync: () => ({ keys: [...values.keys()] }),
  getStorageSync: key => values.has(key) ? structuredClone(values.get(key)) : '',
  setStorageSync: (key, value) => { values.set(key, structuredClone(value)) },
}
module.exports = { storageWx }
