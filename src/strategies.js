export const strategyPresets = {
  gto: ['偏 GTO · 平衡型', '偏 GTO 的平衡策略：以位置、有效筹码、底池赔率、范围优势和阻断牌决策，保护过牌范围，混合价值下注与合理诈唬，不因单手输赢偏离策略。不要宣称拥有求解器结果。', '练习平衡打法；这是策略提示，不是精确 GTO 解算。'],
  tag: ['紧凶 TAG', '采用紧凶 TAG 打法：翻前选择较强且有可玩性的起手牌，重视位置，减少边缘牌跟入；入池后倾向主动加注。翻后以价值下注为主，结合范围优势和阻断牌选择性诈唬；面对强烈反击能够弃掉边缘牌，不无条件打光筹码。', '练习偷盲、位置优势，以及应对较强的入池范围。'],
  lag: ['松凶 LAG', '采用松凶 LAG 打法：在位置有利时扩大入池和再加注范围，主动争夺底池。翻后根据牌面、范围优势和阻断牌施压，增加合理半诈唬和多街诈唬，同时保护过牌范围；面对明显不利的范围与赔率仍可弃牌，不盲目每街下注。', '练习抓诈唬、抵抗压力和保护过牌范围。'],
  calling_station: ['跟注站', '采用松被动的跟注站打法：翻前较宽跟注，较少再加注。翻后持对子和听牌时偏向跟注，不轻易被小到中等下注赶走，很少主动诈唬；强牌可以价值下注。保持爱跟注的倾向，但面对极差赔率或明显过大的全押仍可弃牌。', '练习薄价值下注，并减少对不爱弃牌对手的诈唬。'],
  nit: ['极紧型 Nit', '采用极紧型 Nit 打法：翻前只用较强起手牌进入底池，弱牌和边缘牌经常直接弃牌。翻后没有强成手或强听牌时偏向保守，面对持续压力容易放弃；强牌时大胆价值下注，再加注范围明显偏强，诈唬很少。', '练习偷盲，并识别极紧玩家突然反击的含义。'],
  maniac: ['疯狂型 Maniac', '采用疯狂型 Maniac 打法：翻前范围很宽，频繁大额加注和再加注；翻后积极使用大额下注、超池下注与全押，诈唬明显多于平衡策略，制造持续压力。不要每次都选择同一动作，也要用强牌打价值；遵守当前合法动作与筹码限制。', '练习耐心抓诈唬、价值诱导和高波动局面的判断。'],
  exploitative: ['剥削型', '采用剥削型打法：根据提供的公开行动历史和明确提供的玩家统计调整。若证据显示对手过度弃牌，增加偷池和诈唬；过度跟注则减少诈唬、扩大价值下注；过度激进则加强诱导和抓诈唬。没有充分证据时回到偏 GTO 的平衡策略，单次动作不视为稳定习惯，不虚构跨手记录或统计。', '目前只提供本手公开历史，没有跨手习惯统计；证据不足时保持平衡。'],
  short_stack: ['短筹码型', '采用重视有效筹码的短码策略：有效筹码较浅时减少被动跟入和需要深筹码兑现的投机牌，优先考虑开池加注、再加注全押及合理的全押跟注范围；结合位置、底池赔率和弃牌率决策。筹码较深时恢复常规平衡打法，不把深码当短码盲目推弃；只依据当前真实筹码行动。', '建议在高级完整配置中将 stack_bb 设为 20 左右；选择预设不会改变牌桌筹码。'],
  weak_spot: ['特定弱点型', '模拟具有固定可识别弱点的对手：翻前跟注范围过宽，较少再加注；翻后持弱对子容易跟小注，但面对大额多街压力会放弃。河牌主动大额下注和加注明显偏价值，几乎不进行纯诈唬。保持这些倾向供训练识别，不在决策摘要以外主动揭示手牌，也不因一手输赢改变预设弱点。', '默认弱点：翻前跟太宽、河牌很少诈唬；可编辑下方文字换成其他漏洞。'],
};

export function validatePlayerTypes(types, opponents) {
  if (types === 'random') return types;
  if (!Array.isArray(types) || types.length < 1 || types.length > 9 || types[0] !== 'human' ||
    types.slice(1).some(t => typeof t !== 'string' || t === 'human' || !['profile', 'random'].includes(t) && !Object.hasOwn(opponents, t))) {
    throw Error('player_types 须为 "random"，或以 "human" 开头的 1–9 项数组；电脑座位须填写 opponents 中的对手标识、profile 或 random');
  }
  return types;
}
export function seatStrategies(opponents, defaultKey, types, players, random) {
  validatePlayerTypes(types, opponents);
  const keys = Object.keys(opponents);
  return Array.from({ length: players }, (_, player) => {
    if (player === 0) return { type: 'human', label: '真人' };
    const requested_type = types === 'random' ? 'random' : types[player] || 'profile';
    const opponent = requested_type === 'random' ? keys[Math.floor(random() * keys.length)] : requested_type === 'profile' ? defaultKey : requested_type;
    if (!Object.hasOwn(opponents, opponent)) throw Error('未知对手：' + opponent);
    const p = opponents[opponent];
    const type = Object.keys(strategyPresets).find(id => strategyPresets[id][1] === p.strategy) || 'profile';
    return { requested_type, opponent, type, label: p.name, provider: p.provider, model: p.model || 'baseline', strategy: p.strategy };
  });
}
export function seatProfile(record, opponents, player) {
  const seat = record.seats?.[player], key = seat?.opponent || record.opponent;
  if (!Object.hasOwn(opponents, key)) throw Error('对手 ' + key + ' 已被移除，请恢复配置后续局');
  const profile = opponents[key], provider = seat?.provider || record.provider;
  if (profile.provider !== provider) throw Error('对手 ' + key + ' 的类型已更改，请恢复原配置后续局');
  return { ...profile, name: seat?.label || record.opponent_name, model: seat?.model || record.model,
    strategy: seat?.strategy || record.strategy, type: seat?.type || 'profile' };
}
