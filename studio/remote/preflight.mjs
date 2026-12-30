// Text checks are suggestions. They never rewrite a user's plan or claim to have viewed the footage.
export function continuityChecks({ plan, kind, character, hasFrame }) {
  if (kind === 'cards') return [];
  const warnings = [];
  const puff = plan.puff || character;
  const first = plan.shots[0];
  if (
    (hasFrame || puff) &&
    !first.visual.match(/姿势|起始|起初|站|坐|趴|躺|朝|面向|手持|正面|侧面|背影|静止/)
  )
    warnings.push('第 1 镜缺少起始姿态。对照首帧写清主体位置、朝向和动作起点。');
  for (const [index, shot] of plan.shots.entries()) {
    const prev = plan.shots[index - 1],
      prefix = '第 ' + (index + 1) + ' 镜';
    const visual = shot.visual,
      camera = shot.camera || '';
    if (puff && /黑色比熊|黑色小狗|金毛|泰迪|柴犬|柯基|短毛黑狗/.test(visual))
      warnings.push(prefix + '出现其他犬种或毛色。若主角是泡芙，请统一为参考图中的白色小比熊。');
    if ((camera.match(/推近|推进|拉远|后拉|横摇|环绕|跟拍|俯冲|升降|固定机位/g) || []).length > 1)
      warnings.push(prefix + '有多种运镜，保留一种或拆成两镜。');
    if (
      (visual.match(/然后|紧接着|接着|再|随后|最后|→/g) || []).length >=
      Math.max(2, Math.floor(shot.duration))
    )
      warnings.push(prefix + '动作切换过多。缩减到一个核心动作，或增加镜头时长。');
    if (shot.zh && !shot.speaker) warnings.push(prefix + '有台词，建议指定说话人或注明画外音。');
    if (
      shot.zh &&
      /闭嘴|嘴巴紧闭|背对镜头|背影|遮住嘴|捂嘴/.test(visual) &&
      !/爸爸|旁白|画外|内心/.test(shot.speaker)
    )
      warnings.push(prefix + '说话时看不到嘴部。调整为正面或侧面，或明确使用画外音。');
    if (prev && !/转场|切到|换景|次日|闪回/.test(visual)) {
      const pairs = [
        [/夜晚|深夜|夜景/, /清晨|正午|白天/],
        [/向左|往左/, /向右|往右/],
        [/室内/, /户外|室外/],
      ];
      if (
        pairs.some(
          ([a, b]) => (a.test(prev.visual) && b.test(visual)) || (b.test(prev.visual) && a.test(visual)),
        )
      )
        warnings.push(prefix + '与上镜时间、场景或运动方向有变化。补充转场或转身动作。');
    }
  }
  return warnings;
}
