// pages/feedback/feedback.js
const { api } = require('../../utils/cloud')
const { isLoggedIn, isCoach } = require('../../utils/auth')
const { markFeedbackRead } = require('../../utils/notify')
const { SUPPORT_CONTACT } = require('../../utils/constants')

function pad(n) { return n < 10 ? '0' + n : '' + n }

function formatTime(value) {
  if (!value) return ''
  const d = new Date(value)
  if (isNaN(d.getTime())) return String(value)
  return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

Page({
  data: {
    isCoach: false,
    types: ['功能建议', '使用问题', '其他'],
    type: '功能建议',
    content: '',
    contact: '',
    submitting: false,
    loading: true,
    list: [],
    pendingCount: 0,
    replyOpen: false,
    replyId: '',
    replyTarget: '',
    replyContent: '',
    replySaving: false,
    contactInfo: SUPPORT_CONTACT,
    hasWechat: !!SUPPORT_CONTACT.wechatId,
    hasPhone: !!SUPPORT_CONTACT.phone
  },

  onShow() {
    if (!isLoggedIn()) {
      wx.navigateBack()
      return
    }
    this.setData({ isCoach: isCoach() })
    this.loadList()
  },

  onPullDownRefresh() {
    this.loadList().finally(() => wx.stopPullDownRefresh())
  },

  async loadList() {
    this.setData({ loading: true })
    try {
      const rows = await api.feedback({ action: 'list' })
      // 会员打开本页即视为看过教练回复，清掉对应未读红点
      if (!isCoach()) markFeedbackRead(rows || [])
      const list = (rows || []).map(item => ({
        ...item,
        timeText: formatTime(item.createdAt || item.created_at || ''),
        resolved: item.status === 'resolved',
        statusText: item.status === 'resolved' ? '已处理' : '待处理',
        roleText: item.role === 'coach' ? '教练' : '会员',
        replyText: String(item.reply || '').trim(),
        replyTimeText: formatTime(item.repliedAt || '')
      }))
      this.setData({
        list,
        pendingCount: list.filter(item => !item.resolved).length,
        loading: false
      })
    } catch (err) {
      console.error('loadFeedback:', err)
      this.setData({ loading: false })
      wx.showToast({ title: err.message || '反馈列表加载失败', icon: 'none' })
    }
  },

  onTypeSelect(e) {
    this.setData({ type: e.currentTarget.dataset.type })
  },

  onContentInput(e) {
    this.setData({ content: e.detail.value })
  },

  onContactInput(e) {
    this.setData({ contact: e.detail.value })
  },

  async submit() {
    if (this.data.submitting) return
    const content = String(this.data.content || '').trim()
    if (!content) {
      wx.showToast({ title: '请先写下你的意见或问题', icon: 'none' })
      return
    }
    this.setData({ submitting: true })
    wx.showLoading({ title: '提交中...', mask: true })
    try {
      await api.feedback({
        action: 'create',
        content,
        contact: String(this.data.contact || '').trim(),
        type: this.data.type
      })
      wx.hideLoading()
      this.setData({ content: '', contact: '', submitting: false })
      wx.showToast({ title: '已收到，感谢你的反馈', icon: 'success' })
      await this.loadList()
    } catch (err) {
      wx.hideLoading()
      this.setData({ submitting: false })
      wx.showToast({ title: (err && err.message) || '提交失败，请重试', icon: 'none', duration: 3000 })
    }
  },

  onCopyWechat() {
    const wechatId = SUPPORT_CONTACT.wechatId
    if (!wechatId) return
    wx.setClipboardData({
      data: wechatId,
      success() {
        wx.showToast({ title: '微信号已复制，去微信添加', icon: 'none', duration: 2500 })
      }
    })
  },

  onCallPhone() {
    const phone = SUPPORT_CONTACT.phone
    if (!phone) return
    wx.makePhoneCall({ phoneNumber: phone })
  },

  onCopyContact(e) {
    const contact = e.currentTarget.dataset.contact
    if (!contact) return
    wx.setClipboardData({
      data: contact,
      success() { wx.showToast({ title: '联系方式已复制', icon: 'success' }) }
    })
  },

  noop() {},

  onOpenReply(e) {
    const { id } = e.currentTarget.dataset
    const item = (this.data.list || []).find(it => it._id === id)
    if (!item) return
    this.setData({
      replyOpen: true,
      replyId: id,
      replyTarget: item.content || '',
      replyContent: item.replyText || ''
    })
  },

  onCloseReply() {
    if (this.data.replySaving) return
    this.setData({ replyOpen: false })
  },

  onReplyInput(e) {
    this.setData({ replyContent: e.detail.value })
  },

  async onReplySubmit() {
    if (this.data.replySaving) return
    const reply = String(this.data.replyContent || '').trim()
    if (!reply) {
      wx.showToast({ title: '请先填写回复内容', icon: 'none' })
      return
    }
    this.setData({ replySaving: true })
    wx.showLoading({ title: '发送中...', mask: true })
    try {
      await api.feedback({ action: 'reply', id: this.data.replyId, reply })
      await this.loadList()
      wx.hideLoading()
      this.setData({ replyOpen: false, replyId: '', replyTarget: '', replyContent: '', replySaving: false })
      wx.showToast({ title: '回复已发送', icon: 'success' })
    } catch (err) {
      wx.hideLoading()
      this.setData({ replySaving: false })
      wx.showToast({ title: (err && err.message) || '回复失败，请重试', icon: 'none', duration: 3000 })
    }
  },

  onToggleStatus(e) {
    const { id } = e.currentTarget.dataset
    // data-* 有时会以字符串传回，这里统一转成布尔值，避免 "false" 被当成 true
    const resolved = e.currentTarget.dataset.resolved === true || e.currentTarget.dataset.resolved === 'true'
    const next = resolved ? 'open' : 'resolved'
    wx.showModal({
      title: next === 'resolved' ? '标记为已处理' : '重新打开这条反馈',
      content: next === 'resolved' ? '标记后状态变为「已处理」，提交人也能看到。' : '重新打开后状态回到「待处理」。',
      // confirmText 最多 4 个字符，超过会导致弹窗直接不显示
      confirmText: next === 'resolved' ? '确认处理' : '重新打开',
      success: async (res) => {
        if (!res.confirm) return
        wx.showLoading({ title: '提交中...', mask: true })
        try {
          await api.feedback({ action: 'resolve', id, status: next })
          await this.loadList()
          wx.hideLoading()
          wx.showToast({ title: next === 'resolved' ? '已标记处理' : '已重新打开', icon: 'success' })
        } catch (err) {
          wx.hideLoading()
          wx.showToast({ title: (err && err.message) || '操作失败', icon: 'none' })
        }
      },
      fail: () => wx.showToast({ title: '操作未完成，请重试', icon: 'none' })
    })
  }
})
