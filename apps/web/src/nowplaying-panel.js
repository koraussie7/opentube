/**
 * src/nowplaying-panel.js — "지금 방송 중" 요약 타일 (좌측 컬럼 하단).
 *
 * 좌측 컬럼이 검증 카드 아래로 비어 보이는 문제를 **실제 정보**로 메운다:
 *   현재 채널 / 화질 / 국가 / 응답 시간 / 생존 채널 요약
 * 데이터는 recommended·catalog 에서 이미 받은 것을 재사용한다(새 API 없음).
 */
export function mountNowPlaying(host, opts = {}) {
  const root = document.createElement('div');
  root.className = 'np-panel';
  host.replaceChildren(root);

  function set({ channel, probe, stats, total }) {
    root.replaceChildren();

    const head = document.createElement('div');
    head.className = 'np-head';
    const t = document.createElement('span');
    t.className = 'np-title';
    t.textContent = '지금 방송 중';
    const live = document.createElement('span');
    live.className = 'np-live';
    live.textContent = 'LIVE';
    head.append(t, live);

    const name = document.createElement('p');
    name.className = 'np-name';
    name.textContent = channel?.name ? `${channel.name}` : '재생 가능한 채널을 찾는 중';

    const grid = document.createElement('dl');
    grid.className = 'np-grid';
    const cell = (k, v, cls) => {
      const d = document.createElement('div');
      d.className = 'np-cell';
      const kk = document.createElement('span');
      kk.className = 'np-k';
      kk.textContent = k;
      const vv = document.createElement('span');
      vv.className = `np-v${cls ? ` ${cls}` : ''}`;
      vv.textContent = v;
      d.append(kk, vv);
      grid.append(d);
    };
    if (channel) {
      const m = channel.meta ?? {};
      const isKr = m.isKr ?? channel.country === 'KR';
      cell('국가', m.country ?? (isKr ? '한국' : channel.country || '—'), isKr ? 'is-kr' : '');
      cell('언어', m.language ?? '—');
      cell('분류', m.category?.label && !m.category.isGeneric ? m.category.label : '종합');
      const hd = /(\d{3,4})p/.exec(channel.name ?? '');
      cell('화질', hd ? `${hd[1]}p` : '—');
      cell('응답', probe?.elapsedMs != null ? `${probe.elapsedMs}ms` : '—');
      cell('세그먼트', probe?.segments != null ? `${probe.segments}개` : '—');
    }
    if (stats) {
      cell('생존', `${stats.alive ?? 0} / ${stats.probed ?? 0}`);
      cell('라이브', `${stats.liveAlive ?? stats.alive ?? 0}`);
      cell('총 채널', total ? `${total}` : '—');
      cell('검사 시간', `${Math.round((stats.elapsedMs ?? 0) / 1000)}s`);
    }

    root.append(head, name, grid);

    if (opts.onNext) {
      const actions = document.createElement('div');
      actions.className = 'np-actions';
      const next = document.createElement('button');
      next.type = 'button';
      next.className = 'np-btn np-primary';
      next.textContent = '다른 채널 보기';
      next.addEventListener('click', () => opts.onNext());
      const list = document.createElement('a');
      list.className = 'np-btn';
      list.href = '#iptv-panel';
      list.textContent = '채널 목록';
      actions.append(next, list);
      root.append(actions);
    }
  }

  return { set };
}
