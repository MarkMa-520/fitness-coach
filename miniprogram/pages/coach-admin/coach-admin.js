// pages/coach-admin/coach-admin.js - 管理员：教练审核与邀请码管理
const { isLoggedIn, isCoach, isAdmin, logout } = require('../../utils/auth')
const { api } = require('../../utils/cloud')

const TABS = [
  { label: '全部', value: 'all' },
  { label: '待审核', value: 'pending' },
  { label: '正常', value: 'active' },
  { label: '已停用', value: 'disabled' }
]

function formatDate(value) {
  if (!value) return ''
  const d = new Date(value)
  if (isNaN(d.getTime())) return String(value).slice(0, 10)
  const pad = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

Page({
  data: {
    allowed: false,
    loading: true,
    tabs: TABS,
    activeTab: 'all',
    allCoaches: [],
    coaches: [],
    invites: [],
    unusedInvites: [],
    stats: { total: 0, active: 0, pending: 0, disabled: 0 },
    generating: false
  },

  onShow() {
    this.init()
  },

  async onPullDownRefresh() {
    try {
      if (isLoggedIn() && isCoach() && isAdmin()) await this.load()
    } finally {
      wx.stopPullDownRefresh()
    }
  },

  init() {
    const ok = isLoggedIn() && isCoach() && isAdmin()
    this.setData({ allowed: ok })
    if (ok) this.load()
    else this.setData({ loading: false })
  },

  async load() {
    if (this.data.loading !== true) this.setData({ loading: true })
    try {
      const res = await api.coachAdmin({ action: 'list' })
      const allCoaches = (res.coaches || []).map(c => ({
        ...c,
        statusText: c.status === 'active' ? '正常' : c.status === 'pending' ? '待审核' : '已停用',
        joinedText: formatDate(c.joinedAt)
      }))
      const invites = (res.invites || []).map(inv => ({
        ...inv,
        createdText: formatDate(inv.createdAt),
        usedText: formatDate(inv.usedAt)
      }))
      this.setData({
        allCoaches,
        invites,
        unusedInvites: invites.filter(inv => !inv.used),
        stats: {
          total: allCoaches.length,
          active: res.activeCount || 0,
          pending: res.pendingCount || 0,
          disabled: res.disabledCount || 0
        },
        loading: false
      })
      this.applyFilter()
    } catch (err) {
      this.setData({ loading: false })
      wx.showToast({ title: err.message || '加载失败', icon: 'none', duration: 3000 })
    }
  },

  applyFilter() {
    const { activeTab, allCoaches } = this.data
    const coaches = activeTab === 'all' ? allCoaches : allCoaches.filter(c => c.status === activeTab)
    this.setData({ coaches })
  },

  onTabTap(e) {
    const { tab } = e.currentTarget.dataset
    if (!tab || tab === this.data.activeTab) return
    this.setData({ activeTab: tab })
    this.applyFilter()
  },

  async onCreateInvite() {
    if (this.data.generating) return
    this.setData({ generating: true })
    try {
      const res = await api.coachAdmin({ action: 'createInvite' })
      this.setData({ generating: false })
      if (res && res.code) {
        wx.showModal({
          title: '邀请码已生成',
          content: `${res.code}\n发给教练填写即可直接开通（一次性使用）`,
          confirmText: '复制',
          cancelText: '关闭',
          success: r => {
            if (r.confirm) wx.setClipboardData({ data: res.code })
          }
        })
        this.load()
      }
    } catch (err) {
      this.setData({ generating: false })
      wx.showToast({ title: err.message || '生成失败', icon: 'none' })
    }
  },

  onCopyInvite(e) {
    const { code } = e.currentTarget.dataset
    if (!code) return
    wx.setClipboardData({ data: code, success: () => wx.showToast({ title: '邀请码已复制', icon: 'success' }) })
  },

  onRevokeInvite(e) {
    const { code } = e.currentTarget.dataset
    if (!code) return
    wx.showModal({
      title: '撤销邀请码',
      content: `撤销后 ${code} 将无法再用于开通教练账号`,
      confirmText: '撤销',
      cancelText: '取消',
      success: async r => {
        if (!r.confirm) return
        try {
          await api.coachAdmin({ action: 'deleteInvite', code })
          wx.showToast({ title: '已撤销', icon: 'success' })
          this.load()
        } catch (err) {
          wx.showToast({ title: err.message || '撤销失败', icon: 'none' })
        }
      }
    })
  },

  onChangeStatus(e) {
    const { openid, status, name } = e.currentTarget.dataset
    if (!openid || !status) return
    const disable = status === 'disabled'
    wx.showModal({
      title: disable ? '停用教练' : '通过审核',
      content: disable
        ? `停用后「${name}」将无法进入教练端，名下会员与数据保留，可随时恢复`
        : `确认让「${name}」正常使用教练端？`,
      confirmText: disable ? '停用' : '通过',
      cancelText: '取消',
      success: async r => {
        if (!r.confirm) return
        try {
          wx.showLoading({ title: '处理中', mask: true })
          await api.coachAdmin({ action: 'setStatus', openid, status })
          wx.hideLoading()
          wx.showToast({ title: disable ? '已停用' : '已通过', icon: 'success' })
          this.load()
        } catch (err) {
          wx.hideLoading()
          wx.showToast({ title: err.message || '操作失败', icon: 'none', duration: 3000 })
        }
      }
    })
  },

  onBackHome() {
    wx.reLaunch({ url: '/pages/index/index' })
  },

  async onRelogin() {
    logout()
    wx.reLaunch({ url: '/pages/index/index' })
  }
})
