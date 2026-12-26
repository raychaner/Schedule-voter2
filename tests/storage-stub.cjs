const values = new Map()
const taroStorage = {
  getStorageInfoSync: () => ({ keys: [...values.keys()] }),
  getStorageSync: key => values.has(key) ? structuredClone(values.get(key)) : '',
  setStorageSync: (key, value) => { values.set(key, structuredClone(value)) },
  removeStorageSync: key => { values.delete(key) },
}
module.exports = { taroStorage }
