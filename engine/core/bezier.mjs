/** 几何小工具：二次贝塞尔取点与弧长数值积分（规格书 3.2）。 */

export function quadPoint(p0, c, p1, t) {
  const u = 1 - t;
  return {
    x: u * u * p0.x + 2 * u * t * c.x + t * t * p1.x,
    y: u * u * p0.y + 2 * u * t * c.y + t * t * p1.y,
  };
}

/** 等分 200 段折线累加，不查表、不用近似公式 */
export function quadLength(p0, c, p1, segments = 200) {
  let len = 0;
  let prev = quadPoint(p0, c, p1, 0);
  for (let i = 1; i <= segments; i++) {
    const cur = quadPoint(p0, c, p1, i / segments);
    len += Math.hypot(cur.x - prev.x, cur.y - prev.y);
    prev = cur;
  }
  return len;
}

export const round = (v, digits = 1) => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};
