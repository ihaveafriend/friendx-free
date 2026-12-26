const $ = selector => document.querySelector(selector)
const paths = {
  out:'M6 18 18 6M7 6h11v11', date:'M4 5h16v16H4zM4 10h16M8 3v4m8-4v4',
  grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
  reset:'M4 10a8 8 0 1 1 1 7M4 4v6h6', moon:'M20 15A9 9 0 0 1 9 3a9 9 0 1 0 11 12Z',
  sun:'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v6l3 1',
  card:'M2 5h20v14H2zM2 10h20M6 15h3', user:'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0',
  world:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M3 12h18M12 3q-8 9 0 18 8-9 0-18'
}
function icon(name) {
  return '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[name]+'"/></svg>'
}
for (const root of [document, $('#item').content]) {
  root.querySelectorAll('i').forEach(i => i.outerHTML = icon(i.dataset.icon))
}
const system = matchMedia('(prefers-color-scheme: dark)')
function theme() {
  const dark = (localStorage.theme || (system.matches ? 'dark':'light')) === 'dark'
  document.documentElement.dataset.theme = dark ? 'dark':'light'
  $('#theme').innerHTML = icon(dark ? 'sun':'moon')
  $('#theme').setAttribute('aria-pressed',dark)
}
$('#theme').onclick = () => {
  localStorage.theme = document.documentElement.dataset.theme === 'dark' ? 'light':'dark'
  theme()
}
system.onchange = theme
theme()

const categories = ['ChatGPT / OpenAI','Claude / Anthropic','Google / Gemini','DeepSeek','国内 AI 大厂','免费 API / 算力','开发工具','其他']
const verdict = {worth:'值', caution:'谨慎', not_worth:'不值', unverified:'待核实', expired:'已过期'}
let offers = []
let grouped = false
let selected = ''
function bj() {
  return new Date(Date.now()+28800000).toISOString().slice(0,16).replace('T',' ')
}
function state(row, now) {
  return row.status==='expired' || (row.deadline_bj && row.deadline_bj<=now) ? 'expired' : row.verdict
}
function binding(row) {
  return row.card_note || (row.need_card===null ? '待核实' : row.need_card ? '需要绑卡':'免绑卡')
}
function element(tag, value) {
  const node = document.createElement(tag)
  node.textContent = value
  return node
}
function card(row, now) {
  const node = $('#item').content.firstElementChild.cloneNode(true)
  const find = selector => node.querySelector(selector)
  node.className = state(row,now)
  find('img').src = 'icons/'+row.id+'.svg'
  find('img').onerror = event => event.target.hidden = true
  find('b').textContent = row.vendor
  find('.meta small').textContent = row.category
  find('strong').textContent = verdict[node.className]
  find('h3').textContent = row.title
  if (row.original_claim) find('.claim').textContent = '原帖说法：'+row.original_claim
  find('.use').textContent = row.plain_use
  const facts = [['card','绑卡',binding(row)],['reset','续费',row.auto_renew],
    ['world','地区 / 网络',row.region_limit],['user','账号',row.account_requirement]]
  for (const [symbol,label,value] of facts) {
    const term = element('dt',label)
    term.insertAdjacentHTML('afterbegin',icon(symbol))
    find('dl').append(term,element('dd',value))
  }
  find('.deadline span').textContent = row.deadline_bj ? row.deadline_bj+'（北京时间）':'官方未注明'
  find('.source').href = row.source_url
  find('.source').textContent = '来源 · '+row.source_author
  find('.bottom small').textContent = row.verified_at_bj.slice(0,10)+' 核验（北京时间）'
  find('.official').href = row.official_url
  return node
}
function render() {
  const now = bj()
  $('#today').textContent = offers.filter(r=>r.published_date_bj===now.slice(0,10)).length
  $('#daily').setAttribute('aria-pressed',!grouped)
  $('#groups').setAttribute('aria-pressed',grouped)
  $('#categories').hidden = !grouped && !selected
  $('#categories').replaceChildren(...['',...categories].map(name=>{
    const btn = element('button',name || '全部分类')
    btn.setAttribute('aria-pressed',name===selected)
    btn.onclick = () => { selected=name; render() }
    return btn
  }))
  const query = $('#keyword').value.trim().toLowerCase()
  const vendor = $('#vendor').value
  const rows = offers.filter(r=>
    (!selected || selected===r.category) && (!vendor || r.vendor===vendor) &&
    (!$('#worth').checked || state(r,now)==='worth') &&
    (!$('#nocard').checked || r.need_card===false) &&
    [r.title,r.vendor,r.plain_use,r.original_claim,binding(r),r.auto_renew,r.region_limit,r.account_requirement].join(' ').toLowerCase().includes(query))
  $('#count').textContent = '共 '+rows.length+' 条'
  const output = $('#results')
  output.replaceChildren()
  if (!rows.length) output.append(element('p','没有匹配的羊毛，试试换个关键词或重置筛选。'))
  const key = grouped ? 'category':'published_date_bj'
  const labels = grouped ? categories : [...new Set(rows.map(r=>r[key]))].sort().reverse()
  for (const name of labels) {
    const items = rows.filter(r=>r[key]===name)
    if (!items.length) continue
    const heading = element('h2',name)
    heading.append(element('small',grouped ? items.length+' 条':'北京时间'))
    const grid = element('div','')
    grid.className='cards'
    grid.append(...items.map(r=>card(r,now)))
    output.append(heading,grid)
  }
}
$('#daily').onclick = () => { grouped=false; render() }
$('#groups').onclick = () => { grouped=true; render() }
$('.filters').oninput = render
$('#reset').onclick = () => {
  selected = $('#keyword').value = $('#vendor').value = ''
  $('#worth').checked = $('#nocard').checked = false
  render()
}
fetch('offers.json',{cache:'no-cache'}).then(response=>response.json()).then(rows=>{
  offers=rows
  for (const name of new Set(rows.map(r=>r.vendor))) $('#vendor').add(new Option(name,name))
  render()
  let minute=bj()
  setInterval(()=>{
    if (minute!==bj()) { minute=bj(); render() }
  },1000)
}).catch(()=>$('#results').textContent='数据加载失败，请刷新重试。')
