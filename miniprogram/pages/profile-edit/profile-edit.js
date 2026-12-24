// pages/profile-edit/profile-edit.js
const { api, uploadFile } = require('../../utils/cloud')
const { isLoggedIn, getCurrentUser, updateCachedUser } = require('../../utils/auth')

Page({
  data: {
    avatar: '',
    avatarChanged: false,
    nickName: '',
    isCoach: false,
    saving: false
  },

  onLoad() {
    if (!isLoggedIn()) {
      wx.navigateBack()
      return
    }
    const user = getCurrentUser() || {}
    const rawNick = user.nickName === '微信用户' ? '' : (user.nickName || '')
    this.setData({
      avatar: user.avatarUrl || user.avatar || '',
      nickName: rawNick,
      isCoach: user.role === 'coach'
    })
  },

  onChooseAvatar(e) {
    const avatarUrl = e && e.detail && e.detail.avatarUrl
    if (avatarUrl) this.setData({ avatar: avatarUrl, avatarChanged: true })
  },

  onNickInput(e) {
    this.setData({ nickName: e.detail.value })
  },

  onNickBlur(e) {
    this.setData({ nickName: e.detail.value })
  },

  async onSave() {
    if (this.data.saving) return
    const nickName = String(this.data.nickName || '').trim()
    if (!nickName) {
      wx.showToast({ title: '请填写昵称', icon: 'none' })
      return
    }
    if (nickName.length > 20) {
      wx.showToast({ title: '昵称最多 20 个字', icon: 'none' })
      return
    }
    this.setData({ saving: true })
    wx.showLoading({ title: '保存中...', mask: true })
    try {
      let avatar = this.data.avatar || ''
      if (this.data.avatarChanged && avatar) {
        // 头像压缩后内嵌保存，不依赖云存储上传通道
        avatar = await uploadFile(`avatars/${Date.now()}.jpg`, avatar)
      }
      const res = await api.updateProfile({ nickName, avatar })
      updateCachedUser((res && res.userInfo) || { nickName, avatar })
      wx.hideLoading()
      wx.showToast({ title: '资料已更新', icon: 'success' })
      setTimeout(() => wx.navigateBack(), 900)
    } catch (err) {
      wx.hideLoading()
      wx.showToast({ title: (err && err.message) || '保存失败，请重试', icon: 'none', duration: 3000 })
    } finally {
      this.setData({ saving: false })
    }
  }
})
