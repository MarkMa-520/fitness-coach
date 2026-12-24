// cloudfunctions/login/index.js - 登录云函数
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext();

  // ============================================
  // action === 'register'：首次注册角色
  // ============================================
  if (event.action === 'register') {
    const { role, nickName, avatar, coachId } = event;

    // 检查用户是否已存在
    const existing = await db.collection('users').where({ openid: OPENID }).get();
    
    if (existing.data.length > 0) {
      // 已存在，更新角色
      const user = existing.data[0];
      const updateData = { role, nickName, avatar };
      // 会员角色且提供了 coachId，则绑定教练
      if (role === 'member' && coachId) {
        updateData.coachId = coachId;
      }
      await db.collection('users').doc(user._id).update({
        data: updateData
      });
      return {
        success: true,
        openid: OPENID,
        role,
        userInfo: { ...user, ...updateData }
      };
    }

    // 新用户，创建记录
    const newUser = {
      openid: OPENID,
      role,
      nickName: nickName || '用户',
      avatar: avatar || '',
      coachId: role === 'member' ? (coachId || '') : '',
      gender: 0,
      height: 0,
      weight: 0,
      goal: '',
      level: '',
      joinDate: new Date().toISOString().split('T')[0],
      createdAt: db.serverDate()
    };

    const result = await db.collection('users').add({ data: newUser });

    return {
      success: true,
      openid: OPENID,
      role,
      userInfo: { _id: result._id, ...newUser }
    };
  }

  // ============================================
  // 默认：查询用户信息
  // ============================================
  const userResult = await db.collection('users').where({ openid: OPENID }).get();

  if (userResult.data.length === 0) {
    // 新用户，未注册角色
    return {
      success: true,
      openid: OPENID,
      role: null,
      userInfo: null,
      isNew: true
    };
  }

  const user = userResult.data[0];
  return {
    success: true,
    openid: OPENID,
    role: user.role,
    userInfo: user,
    isNew: false
  };
};
