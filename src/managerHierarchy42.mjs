// Customer status is not proof of delivery. Trace parent links separately from segment membership.
export function traceParent(row, parents, isHead) {
  const seen = new Set()
  for (;;) {
    const [id, parent, major, middle, minor] = row
    if (!id) return '코드 없음'
    if (seen.has(id)) return '다중 순환'
    seen.add(id)
    if (!parent) return '본사 공란'
    if (parent === id) return id === major && !middle && !minor && isHead(id) ? '최상위 자기참조' : '자기참조 검토'
    const next = parents.get(parent)
    if (!next?.length) return '부모 미등록'
    if (next.length !== 1) return '부모 중복'
    row = next[0]
  }
}
export function middleHint(label, brands) {
  if (/택배|직배|직송|간선|픽업|위탁/.test(label)) return '배송방식 표기'
  if (/계약|정산|단가/.test(label)) return '계약·정산 표기'
  if (brands.size > 1) return '복수 귀속'
  if (/관리|본사|중코드|미운영/.test(label)) return '관리 표기'
  return brands.size ? '단일 귀속 관측' : '근거 부족'
}
