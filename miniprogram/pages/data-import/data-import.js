const { api } = require('../../utils/cloud')
Page({
  data: { text: '', importing: false },
  onInput(e) { this.setData({ text: e.detail.value }) },
  async submit() {
    if (!this.data.text.trim()) return wx.showToast({ title: '请先粘贴导入数据', icon: 'none' })
    let payload
    try { payload = JSON.parse(this.data.text) } catch (err) { return wx.showToast({ title: 'JSON格式不正确', icon: 'none' }) }
    if (!Array.isArray(payload.members) && !Array.isArray(payload.bodyTests)) return wx.showToast({ title: '需要 members 或 bodyTests 数组', icon: 'none' })
    this.setData({ importing: true })
    try {
      const result = await api.importFeishuData(payload)
      wx.hideLoading()
      wx.showModal({ title: '导入完成', content: `会员 ${result.members} 条，体测 ${result.bodyTests} 条`, showCancel: false })
    } catch (err) {
      wx.hideLoading()
      wx.showToast({ title: err.message || '导入失败', icon: 'none' })
    }
    this.setData({ importing: false })
  }
})
