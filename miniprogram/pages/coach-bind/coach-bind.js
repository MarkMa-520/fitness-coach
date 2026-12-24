const { api } = require('../../utils/cloud')
const { isLoggedIn, isCoach } = require('../../utils/auth')

function withTimeout(promise, timeout, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeout)
    Promise.resolve(promise).then(
      result => { clearTimeout(timer); resolve(result) },
      err => { clearTimeout(timer); reject(err) }
    )
  })
}

Page({
  data: { code: '', loading: false, bound: false, member: null, submitting: false, loadError: '' },
  onShow() { this.load() },
  async load() {
    const requestId = (this._loadRequestId || 0) + 1
    this._loadRequestId = requestId
    if (!isLoggedIn() || isCoach()) return this.setData({ loading: false, loadError: '' })
    this.setData({ loading: false, loadError: '' })
    try {
      const result = await withTimeout(api.bindingStatus(), 8000, '绑定状态查询超时，请检查网络后重试')
      if (requestId !== this._loadRequestId) return
      this.setData({ loading: false, bound: result.bound, member: result.member })
    } catch (err) {
      if (requestId !== this._loadRequestId) return
      this.setData({ loading: false, loadError: err.message || '绑定状态加载失败' })
      wx.showToast({ title: err.message || '绑定状态加载失败', icon: 'none', duration: 3500 })
    }
  },
  onInput(e) { this.setData({ code: e.detail.value.toUpperCase() }) },
  async bind() {
    if (this.data.submitting) return
    if (this.data.code.trim().length !== 8) return wx.showToast({ title: '请输入8位绑定码', icon: 'none' })
    this.setData({ submitting: true })
    try {
      await withTimeout(api.bindCoach(this.data.code), 15000, '绑定请求超时，请稍后重试')
      wx.showToast({ title: '绑定成功', icon: 'success' })
      await this.load()
    } catch (err) {
      wx.showToast({ title: err.message || '绑定失败', icon: 'none', duration: 3500 })
    } finally {
      this.setData({ submitting: false })
    }
  },
  unbind() {
    wx.showModal({
      title: '解除绑定', content: '解绑后将看不到教练为你安排的计划和反馈。确定解绑吗？',
      confirmText: '确定解绑', confirmColor: '#e05454',
      success: async res => {
        if (!res.confirm) return
        try {
          await withTimeout(api.unbindCoach(), 15000, '解绑请求超时，请稍后重试')
          wx.showToast({ title: '已解绑', icon: 'success' })
          await this.load()
        } catch (err) { wx.showToast({ title: err.message || '解绑失败', icon: 'none' }) }
      }
    })
  },
  goHome() { wx.switchTab({ url: '/pages/index/index' }) }
})
