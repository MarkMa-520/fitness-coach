// pages/coach-apply/coach-apply.js - 教练申请 / 邀请码开通 / 审核进度
const { getCurrentUser, applyAsCoach, loginAs } = require('../../utils/auth')
const { api } = require('../../utils/cloud')

Page({
  data: {
    mode: 'form',
    nickName: '',
    inviteCode: '',
    submitting: false,
    refreshing: false
  },

  onLoad() {
    const cached = getCurrentUser() || {}
    const nick = String(cached.nickName || '').trim()
    this.setData({ nickName: nick && nick !== '微信用户' ? nick : '' })
    this.checkStatus()
  },

  async checkStatus() {
    this.setData({ refreshing: true })
    try {
      const identity = await api.login()
      if (!identity.role) {
        this.setData({ mode: 'form' })
      } else if (identity.role === 'member') {
        this.setData({ mode: 'member' })
      } else {
        const status = identity.status || 'active'
        this.setData({ mode: ['pending', 'active', 'disabled'].includes(status) ? status : 'active' })
      }
    } catch (err) {
      wx.showToast({ title: err.message || '状态查询失败', icon: 'none' })
    } finally {
      this.setData({ refreshing: false })
    }
  },

  onNickInput(e) {
    this.setData({ nickName: e.detail.value })
  },

  onCodeInput(e) {
    const code = String(e.detail.value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
    this.setData({ inviteCode: code })
    return code
  },

  async onSubmit() {
    if (this.data.submitting) return
    const nick = String(this.data.nickName || '').trim()
    if (!nick) return wx.showToast({ title: '请填写教练称呼', icon: 'none' })
    const code = String(this.data.inviteCode || '').trim().toUpperCase()
    if (code && !/^[A-Z2-9]{8}$/.test(code)) {
      return wx.showToast({ title: '邀请码为8位字母数字', icon: 'none' })
    }
    this.setData({ submitting: true })
    wx.showLoading({ title: '提交中', mask: true })
    try {
      const result = await applyAsCoach({ nickName: nick, inviteCode: code })
      wx.hideLoading()
      this.setData({ submitting: false })
      if (result.status === 'active') {
        wx.showToast({ title: '教练账号已开通', icon: 'success' })
        setTimeout(() => wx.reLaunch({ url: '/pages/index/index' }), 700)
      } else {
        this.setData({ mode: 'pending' })
      }
    } catch (err) {
      wx.hideLoading()
      this.setData({ submitting: false })
      wx.showToast({ title: err.message || '提交失败，请重试', icon: 'none', duration: 3500 })
    }
  },

  async onRefresh() {
    if (this.data.refreshing) return
    await this.checkStatus()
    if (this.data.mode === 'active') wx.showToast({ title: '审核已通过', icon: 'success' })
    else if (this.data.mode === 'pending') wx.showToast({ title: '仍在审核中', icon: 'none' })
  },

  async onEnterCoach() {
    try {
      wx.showLoading({ title: '登录中', mask: true })
      await loginAs('coach')
      wx.hideLoading()
      wx.reLaunch({ url: '/pages/index/index' })
    } catch (err) {
      wx.hideLoading()
      wx.showToast({ title: err.message || '登录失败', icon: 'none', duration: 3500 })
    }
  },

  onBackHome() {
    wx.reLaunch({ url: '/pages/index/index' })
  }
})
