// utils/auth.js - 认证授权工具

const { STORAGE_KEYS, ROLES } = require('./constants')
const { api } = require('./cloud')

/**
 * 登录并获取用户信息
 */
function saveLoginData(data, wxUserInfo) {
  const { openid, userInfo, role } = data
  if (openid) {
    wx.setStorageSync(STORAGE_KEYS.OPENID, openid)
    getApp().globalData.openid = openid
  }
  const mergedUserInfo = { ...(wxUserInfo || {}), ...(userInfo || {}) }
  // profiles 里统一存 avatar，页面按 avatarUrl 读取，这里做一次双写同步。
  const avatar = mergedUserInfo.avatarUrl || mergedUserInfo.avatar || ''
  if (avatar) { mergedUserInfo.avatar = avatar; mergedUserInfo.avatarUrl = avatar }
  if (mergedUserInfo.nickName || mergedUserInfo.avatarUrl || role) {
    wx.setStorageSync(STORAGE_KEYS.USER_INFO, mergedUserInfo)
    getApp().globalData.userInfo = mergedUserInfo
  }
  if (role === ROLES.COACH || role === ROLES.MEMBER) {
    wx.setStorageSync(STORAGE_KEYS.ROLE, role)
    wx.setStorageSync('WB_CLOUD_READY', true)
    getApp().globalData.role = role
    getApp().globalData.isLogin = true
  } else {
    // 微信授权成功但尚未选择身份，不算完成注册。
    wx.removeStorageSync(STORAGE_KEYS.ROLE)
    wx.removeStorageSync('WB_CLOUD_READY')
    getApp().globalData.role = null
    getApp().globalData.isLogin = false
  }
  return data
}

function login() {
  return api.login().then(data => saveLoginData(data))
}

/**
 * 检查是否已登录
 * 注：云函数 login 不返回 token，改为检查 openid + userInfo
 */
function isLoggedIn() {
  const role = wx.getStorageSync(STORAGE_KEYS.ROLE)
  return wx.getStorageSync('WB_CLOUD_READY') === true && !!wx.getStorageSync(STORAGE_KEYS.OPENID) && !!wx.getStorageSync(STORAGE_KEYS.USER_INFO) && (role === ROLES.COACH || role === ROLES.MEMBER)
}

/**
 * 获取当前用户信息
 */
function getCurrentUser() {
  return wx.getStorageSync(STORAGE_KEYS.USER_INFO) || null
}

/**
 * 更新本地缓存的用户资料（昵称 / 头像），用于「我的 → 编辑资料」
 */
function updateCachedUser(patch = {}) {
  const current = wx.getStorageSync(STORAGE_KEYS.USER_INFO) || {}
  const next = { ...current, ...patch }
  const avatar = next.avatarUrl || next.avatar || ''
  if (avatar) { next.avatar = avatar; next.avatarUrl = avatar }
  wx.setStorageSync(STORAGE_KEYS.USER_INFO, next)
  const app = getApp()
  if (app && app.globalData) app.globalData.userInfo = next
  return next
}

/**
 * 获取当前 openid
 */
function getOpenid() {
  return wx.getStorageSync(STORAGE_KEYS.OPENID) || null
}

/**
 * 获取用户角色
 */
function getRole() {
  return wx.getStorageSync(STORAGE_KEYS.ROLE) || ROLES.MEMBER
}

/**
 * 是否为教练
 */
function isCoach() {
  return getRole() === ROLES.COACH
}

/**
 * 退出登录
 */
function logout() {
  wx.removeStorageSync('WB_PREVIEW_MEMBER')
  wx.removeStorageSync('WB_CLOUD_READY')
  Object.values(STORAGE_KEYS).forEach(key => {
    wx.removeStorageSync(key)
  })
  const app = getApp()
  app.globalData.userInfo = null
  app.globalData.openid = null
  app.globalData.role = ROLES.MEMBER
  app.globalData.isLogin = false
}

/**
 * 确保已登录，否则跳转提示
 */
function ensureLogin() {
  if (isLoggedIn()) return true
  wx.showModal({
    title: '提示',
    content: '请先登录',
    showCancel: false,
    confirmText: '去登录',
    success(res) {
      if (res.confirm) {
        wx.reLaunch({ url: '/pages/profile/profile' })
      }
    }
  })
  return false
}

/**
 * 获取微信用户信息
 */
function getWxUserInfo() {
  return new Promise((resolve, reject) => {
    wx.getUserProfile({
      desc: '用于完善用户资料',
      success(res) {
        resolve(res.userInfo)
      },
      fail(err) {
        reject(err)
      }
    })
  })
}

/**
 * 确保已登录，否则弹出登录授权
 * 用于按钮点击时调用，登录成功后继续执行后续操作
 * @returns {Promise<boolean>} 已登录返回 true，用户拒绝则 reject
 */
async function selectRole(wxUserInfo) {
  const selected = await new Promise((resolve, reject) => {
    wx.showModal({
      title: '选择你的身份',
      content: '请选择你将以什么身份使用小程序',
      confirmText: '我是教练',
      cancelText: '我是会员',
      success: res => resolve(res.confirm ? ROLES.COACH : ROLES.MEMBER),
      fail: reject
    })
  })
  const registered = await api.login({
    action: 'register',
    role: selected,
    nickName: (wxUserInfo && wxUserInfo.nickName) || '微信用户',
    avatar: (wxUserInfo && wxUserInfo.avatarUrl) || ''
  })
  return saveLoginData(registered, wxUserInfo)
}

async function loginAs(role) {
  if (role !== ROLES.COACH && role !== ROLES.MEMBER) throw new Error('请选择有效身份')
  const wxUserInfo = await getWxUserInfo()
  const identity = await api.login()
  if (identity.role && identity.role !== role) throw new Error('当前微信已注册为其他身份，请使用对应账号登录')
  const registered = identity.role === role ? identity : await api.login({
    action: 'register', role,
    nickName: wxUserInfo.nickName || '微信用户', avatar: wxUserInfo.avatarUrl || ''
  })
  return saveLoginData(registered, wxUserInfo)
}

function requireLogin() {
  return new Promise((resolve, reject) => {
    if (isLoggedIn()) {
      resolve({ success: true, isNew: false })
      return
    }

    wx.getUserProfile({
      desc: '用于完善个人资料',
      success(res) {
        const wxUserInfo = res.userInfo
        api.login()
          .then(async data => {
            saveLoginData(data, wxUserInfo)
            if (data.role !== ROLES.COACH && data.role !== ROLES.MEMBER) {
              await selectRole(wxUserInfo)
            }
            const completed = await api.login()
            saveLoginData(completed, wxUserInfo)
            resolve(completed)
          })
          .catch(err => {
            console.error('requireLogin: login failed', err)
            reject(err)
          })
      },
      fail(err) {
        console.error('requireLogin: user denied', err)
        reject(err)
      }
    })
  })
}

module.exports = {
  login,
  isLoggedIn,
  getCurrentUser,
  updateCachedUser,
  getOpenid,
  getRole,
  isCoach,
  logout,
  ensureLogin,
  requireLogin,
  getWxUserInfo,
  loginAs
}
