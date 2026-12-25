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
 * 是否为平台管理员（仅管理员可见「教练管理」）
 */
function isAdmin() {
  const user = getCurrentUser() || {}
  return user.isAdmin === true || user.isAdmin === 'true'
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
/**
 * 尝试获取微信昵称/头像（仅用于首次注册时的默认资料）。
 * 注意：wx.getUserProfile 在新版基础库/开发者工具中可能已不可用或直接报错，
 * 它只是可选的锦上添花，绝不能阻断登录；任何失败都静默降级为 {}。
 */
function getWxUserInfo() {
  return new Promise(resolve => {
    let done = false
    const finish = info => {
      if (done) return
      done = true
      resolve(info || {})
    }
    // 个别基础库上该接口既不回调 success 也不回调 fail，兜底超时避免卡住登录
    const timer = setTimeout(() => finish({}), 1500)
    const settle = info => { clearTimeout(timer); finish(info) }
    if (typeof wx.getUserProfile !== 'function') { clearTimeout(timer); return finish({}) }
    try {
      wx.getUserProfile({
        desc: '用于完善用户资料',
        success(res) { settle((res && res.userInfo) || {}) },
        fail() { settle({}) }
      })
    } catch (err) {
      settle({})
    }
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
  if (selected === ROLES.COACH) {
    const identity = await api.login()
    if (!identity.role) throw new Error('请回到首页点「我是教练」，填写邀请码或提交教练申请')
    if (identity.role !== ROLES.COACH) throw new Error('当前微信已注册为会员账号，请使用教练本人微信')
    const status = identity.status || 'active'
    if (status === 'pending') throw new Error('教练申请正在等待管理员审核')
    if (status === 'disabled') throw new Error('教练账号已停用，请联系管理员')
    return saveLoginData(identity, wxUserInfo)
  }
  const registered = await api.login({
    action: 'register',
    role: ROLES.MEMBER,
    nickName: (wxUserInfo && wxUserInfo.nickName) || '微信用户',
    avatar: (wxUserInfo && wxUserInfo.avatarUrl) || ''
  })
  return saveLoginData(registered, wxUserInfo)
}

async function loginAs(role) {
  if (role !== ROLES.COACH && role !== ROLES.MEMBER) throw new Error('请选择有效身份')
  const wxUserInfo = await getWxUserInfo()
  const identity = await api.login()
  if (identity.role && identity.role !== role) {
    if (role === ROLES.COACH && identity.role === ROLES.MEMBER) {
      throw new Error('当前微信已注册为会员账号，请使用教练本人微信申请')
    }
    throw new Error('当前微信已注册为其他身份，请使用对应账号登录')
  }
  if (role === ROLES.COACH) {
    // 教练必须凭邀请码或管理员审核开通：新账号先走申请页，待审核账号去查看进度
    if (!identity.role) return { needApply: true }
    const status = identity.status || 'active'
    if (status === 'pending') return { pending: true }
    if (status === 'disabled') throw new Error('教练账号已停用，请联系管理员')
    return saveLoginData(identity, wxUserInfo)
  }
  const registered = identity.role === ROLES.MEMBER
    ? identity
    : await api.login({
      action: 'register',
      role: ROLES.MEMBER,
      nickName: (wxUserInfo && wxUserInfo.nickName) || '微信用户',
      avatar: (wxUserInfo && wxUserInfo.avatarUrl) || ''
    })
  return saveLoginData(registered, wxUserInfo)
}

/**
 * 静默同步云端身份（管理员标记、启用/停用状态）到本地缓存。
 * 被停用或仍在待审核的教练会被清理本地登录态。
 */
async function refreshProfile() {
  const wxUserInfo = getCurrentUser() || {}
  const data = await api.login()
  if (!data || !data.role) return data || null
  if (data.role === ROLES.COACH) {
    const status = data.status || 'active'
    if (status === 'disabled' || status === 'pending') {
      logout()
      return data
    }
  }
  saveLoginData(data, wxUserInfo)
  return data
}

/**
 * 提交教练申请（填写有效邀请码则直接开通，否则进入待审核）
 */
async function applyAsCoach(params = {}) {
  const result = await api.applyCoach({
    inviteCode: params.inviteCode || '',
    nickName: String(params.nickName || '').trim() || '微信用户'
  })
  const status = (result && result.status) || 'pending'
  if (status === 'active') {
    const identity = await api.login()
    saveLoginData(identity, {})
  }
  return { success: true, status }
}

// 确保已登录：不再依赖 wx.getUserProfile，只走云会话 + profiles 身份
async function requireLogin() {
  if (isLoggedIn()) return { success: true, isNew: false }
  const wxUserInfo = await getWxUserInfo()
  let data = await api.login()
  if (data.role === ROLES.COACH) {
    const status = data.status || 'active'
    if (status === 'disabled') throw new Error('教练账号已停用，请联系管理员')
    if (status === 'pending') throw new Error('教练申请正在等待管理员审核')
  }
  if (data.role !== ROLES.COACH && data.role !== ROLES.MEMBER) {
    data = await selectRole(wxUserInfo)
  }
  saveLoginData(data, wxUserInfo)
  const completed = await api.login()
  saveLoginData(completed, wxUserInfo)
  return completed
}

module.exports = {
  login,
  isLoggedIn,
  getCurrentUser,
  updateCachedUser,
  getOpenid,
  getRole,
  isCoach,
  isAdmin,
  logout,
  ensureLogin,
  requireLogin,
  getWxUserInfo,
  loginAs,
  applyAsCoach,
  refreshProfile
}
