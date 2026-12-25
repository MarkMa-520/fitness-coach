// app.js - 小程序入口
App({
  globalData: {
    userInfo: null,
    role: null,        // 'coach' 或 'member'
    openid: null,
    cloudEnv: null,    // 云环境ID，会在初始化时设置
    privacyPresenter: null, // 当前可见页面上的隐私引导弹窗组件
    privacyQueue: []        // 还没有弹窗承接的隐私授权请求
  },

  onLaunch() {
    // 隐私授权引导：调用隐私接口而用户尚未同意《隐私保护指引》时触发
    this.initPrivacy();

    // ============================================
    // 【重要】云环境初始化
    // 你在微信开发者工具中开通云开发后，会获得一个"环境ID"
    // 请把下面的 'your-cloud-env-id' 替换成你的真实环境ID
    // ============================================
    // 云服务由 utils/cloud.js 统一初始化。

    // 检查更新
    this.checkUpdate();
  },

  /**
   * 注册隐私授权监听：交由当前页面里的 privacy-popup 组件弹出品牌引导弹窗，
   * 用户同意后调用 resolve 继续原接口；页面没有弹窗组件时先挂起，切到带弹窗的页面补弹。
   */
  initPrivacy() {
    if (!wx.onNeedPrivacyAuthorization) return;
    wx.onNeedPrivacyAuthorization((resolve) => {
      const presenter = this.globalData.privacyPresenter;
      if (presenter && typeof presenter.open === 'function') {
        presenter.open([resolve]);
      } else {
        this.globalData.privacyQueue.push(resolve);
      }
    });
  },

  /**
   * 检查小程序版本更新
   */
  checkUpdate() {
    if (wx.getUpdateManager) {
      const updateManager = wx.getUpdateManager();
      updateManager.onCheckForUpdate((res) => {
        if (res.hasUpdate) {
          console.log('发现新版本');
        }
      });
      updateManager.onUpdateReady(() => {
        wx.showModal({
          title: '更新提示',
          content: '新版本已就绪，是否重启应用？',
          success(res) {
            if (res.confirm) {
              updateManager.applyUpdate();
            }
          }
        });
      });
    }
  },

  /**
   * 获取用户登录信息（调用云函数 login）
   */
  async login() {
    const { api } = require('./utils/cloud')
    const result = await api.login()
    this.globalData.openid = result.openid
    this.globalData.role = result.role
    this.globalData.userInfo = result.userInfo
    return result
  }
});
