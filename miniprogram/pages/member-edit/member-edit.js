const { api } = require('../../utils/cloud')

Page({
  data: { recordId: '', form: { name: '', phone: '', gender: '', age: '', goal: '', note: '', status: 'active' }, saving: false },
  onLoad(options) {
    this.setData({ recordId: options.recordId || '' })
    if (options.recordId) {
      api.feishu({ action: 'memberDetail', recordId: options.recordId }).then(data => {
        this.setData({ form: { ...this.data.form, ...data.member } })
      }).catch(err => wx.showToast({ title: err.message, icon: 'none' }))
    }
  },
  onInput(e) { this.setData({ [`form.${e.currentTarget.dataset.field}`]: e.detail.value }) },
  async save() {
    if (!this.data.form.name.trim()) return wx.showToast({ title: '请输入会员姓名', icon: 'none' })
    this.setData({ saving: true })
    try {
      const member = await api.saveMember({ ...this.data.form, recordId: this.data.recordId })
      wx.showToast({ title: '保存成功', icon: 'success' })
      if (member && member.bindCode) {
        wx.showModal({
          title: '将会员绑定码发给会员',
          content: `${this.data.form.name} 的绑定码：\n\n${member.bindCode}\n\n会员选择「我是会员」登录后，输入此码即可绑定你。`,
          // confirmText 最多 4 个字符，超过会导致弹窗不显示
          confirmText: '复制',
          cancelText: '稍后查看',
          success: res => {
            if (res.confirm) wx.setClipboardData({ data: member.bindCode })
            setTimeout(() => wx.navigateBack(), 500)
          },
          fail: () => setTimeout(() => wx.navigateBack(), 500)
        })
      } else {
        setTimeout(() => wx.navigateBack(), 800)
      }
    } catch (err) {
      wx.showToast({ title: err.message || '保存失败', icon: 'none' })
      this.setData({ saving: false })
    }
  }
})
