// cloudfunctions/getExercises/index.js - 获取动作库
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;

exports.main = async (event, context) => {
  try {
    // ============================================
    // action === 'list'：获取动作列表
    // ============================================
    if (event.action === 'list' || !event.action) {
      const { category, limit } = event;
      
      let query = db.collection('exercises');
      
      // 按分类筛选
      if (category && category !== 'all') {
        query = query.where({ category });
      }

      // 排序
      query = query.orderBy('createdAt', 'desc');

      // 限制数量
      if (limit) {
        query = query.limit(limit);
      }

      const result = await query.get();

      return {
        success: true,
        data: result.data
      };
    }

    // ============================================
    // action === 'detail'：获取动作详情
    // ============================================
    if (event.action === 'detail' && event.exerciseId) {
      const result = await db.collection('exercises').doc(event.exerciseId).get();
      return {
        success: true,
        data: result.data
      };
    }

    // ============================================
    // action === 'create'：教练添加动作（后续开发）
    // ============================================
    if (event.action === 'create') {
      const { name, category, level, videoUrl, coverUrl, description, tips, muscles } = event;
      
      const newExercise = {
        name,
        category,
        level: level || '新手',
        equipment: event.equipment || '自重',
        videoUrl: videoUrl || '',
        coverUrl: coverUrl || '',
        description: description || '',
        tips: tips || [],
        muscles: muscles || [],
        createdAt: db.serverDate()
      };

      const result = await db.collection('exercises').add({ data: newExercise });
      
      return {
        success: true,
        exerciseId: result._id
      };
    }

    return { success: false, message: '未知的 action' };
  } catch (err) {
    console.error('getExercises 错误:', err);
    return { success: false, message: err.message };
  }
};
