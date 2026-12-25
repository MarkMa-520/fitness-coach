// components/privacy-popup/privacy-popup.js
// 隐私授权引导弹窗：承接 wx.onNeedPrivacyAuthorization 事件。
// 当页面调用隐私接口（选照片、摄像头、剪贴板、头像、微信资料）且用户尚未同意隐私指引时，
// app.js 会把本次授权请求转给当前页面的弹窗组件，用户同意后原调用自动继续。
const DEFAULT_CONTRACT = '《教练小本本小程序隐私保护指引》'

Component({
  data: {
    visible: false,
    contractName: DEFAULT_CONTRACT
  },

  lifetimes: {
    attached() {
      this._pending = []
      this._loadContractName()
    },
    detached() {
      this._releasePresenter()
    }
  },

  pageLifetimes: {
    show() {
      this._claimPresenter()
    },
    hide() {
      this._releasePresenter()
    }
  },

  methods: {
    // 当前可见页面的弹窗成为授权事件的承接者；若有挂起的请求立即补弹
    _claimPresenter() {
      const app = getApp()
      if (!app || !app.globalData) return
      app.globalData.privacyPresenter = this
      const queue = app.globalData.privacyQueue
      if (queue && queue.length) {
        this.open(queue.splice(0, queue.length))
      }
    },

    _releasePresenter() {
      const app = getApp()
      if (app && app.globalData && app.globalData.privacyPresenter === this) {
        app.globalData.privacyPresenter = null
      }
    },

    _loadContractName() {
      if (!wx.getPrivacySetting) return
      wx.getPrivacySetting({
        success: (res) => {
          const raw = res && res.privacyContractName
          if (!raw) return
          const name = /^《.*》$/.test(raw) ? raw : `《${raw}》`
          if (name !== this.data.contractName) this.setData({ contractName: name })
        }
      })
    },

    // 由 app.js 的 onNeedPrivacyAuthorization 回调调用
    open(resolveList) {
      const list = Array.isArray(resolveList) ? resolveList : (resolveList ? [resolveList] : [])
      this._pending = (this._pending || []).concat(list)
      if (!this.data.visible) {
        this._loadContractName()
        this.setData({ visible: true })
      }
    },

    _settle(result) {
      const list = this._pending || []
      this._pending = []
      list.forEach((resolve) => {
        try {
          resolve(result)
        } catch (err) {
          console.error('privacy resolve failed:', err)
        }
      })
      this.setData({ visible: false })
    },

    // 必须带上同意按钮的 id，微信据此记录用户已同意
    onAgree() {
      this._settle({ buttonId: 'agree-btn', event: 'agree' })
    },

    onDisagree() {
      this._settle({ event: 'disagree' })
    },

    openContract() {
      if (!wx.openPrivacyContract) return
      wx.openPrivacyContract({
        fail: () => wx.showToast({ title: '暂时无法打开，请稍后重试', icon: 'none' })
      })
    },

    noop() {}
  }
})
