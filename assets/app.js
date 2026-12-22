let produce=[];
let productSource='Agmarknet commodity catalogue naming';

const $ = (selector) => document.querySelector(selector);
const storeKey = 'smart-grocery-purchases-v1';
const legacyStoreKey = 'sabzi-purchases-v1';
const today = new Date();

function isoDate(offset=0){
  const d = new Date(today); d.setDate(d.getDate()+offset);
  return d.toISOString().slice(0,10);
}

function seedPurchases(){
  const rows=[];
  produce.forEach((p,pi)=>{
    const base=Math.round(p.retail*1.18);
    for(let i=0;i<30;i+=3){
      const variation=((i/3)%7-3)*1.5+(pi%3)*.6;
      rows.push({id:`seed-${p.name}-${i}`,product:p.name,category:p.category,date:isoDate(-i),qty:i===0?1.5:(1+(i%3)*.5),price:Math.max(1,Math.round(base+variation)),shop:i%2?'Horamavu market':'Local vendor'});
    }
  });
  return rows;
}

function loadPurchases(){
  try{
    let stored=null;
    const saved=localStorage.getItem(storeKey);
    const legacy=localStorage.getItem(legacyStoreKey);
    if(saved)stored=JSON.parse(saved);
    else if(legacy){stored=JSON.parse(legacy);localStorage.setItem(storeKey,legacy);localStorage.removeItem(legacyStoreKey);}
    if(stored){
      return stored.map(p=>{const product=produce.find(x=>x.name===canonicalProductName(p.product))||produce[0];return {...p,product:product?.name||p.product,category:product?.category||p.category};});
    }
    return seedPurchases();
  }catch{return seedPurchases();}
}

let purchases=[];

function save(){localStorage.setItem(storeKey,JSON.stringify(purchases));}
function formatDate(date){return new Date(date+'T12:00:00').toLocaleDateString('en-IN',{day:'numeric',month:'short'});}
function money(n){return '₹'+Number(n).toLocaleString('en-IN',{maximumFractionDigits:1});}

function marketPrices(item){
  const todayFactor=1+((today.getDate()%5)-2)*.01;
  const retail=item.retail||50;
  const apmc=item.apmc||36;
  return {retail:Math.round(retail*todayFactor),apmc:Math.round(apmc*todayFactor)};
}

function filteredPurchases(){
  const search=$('#searchInput').value.trim().toLowerCase();
  const category=$('#categoryFilter').value;
  const period=$('#periodFilter').value;
  const cutoff=period==='all'?null:new Date(today);
  if(cutoff)cutoff.setDate(cutoff.getDate()-Number(period));
  return purchases.filter(p=>{
    if(search&&!p.product.toLowerCase().includes(search))return false;
    if(category!=='all'&&p.category!==category)return false;
    if(cutoff&&new Date(p.date+'T12:00:00')<cutoff)return false;
    return true;
  }).sort((a,b)=>b.date.localeCompare(a.date));
}

function renderStats(rows){
  const avg=rows.length?rows.reduce((s,p)=>s+p.price,0)/rows.length:0;
  let weightedRetail=0, retailCount=0, best={saving:0,item:'—'};
  rows.forEach(p=>{const item=produce.find(x=>x.name===p.product);if(!item)return;const mp=marketPrices(item);weightedRetail+=mp.retail;retailCount++;const saving=mp.retail-p.price;if(saving>best.saving)best={saving,item:p.product};});
  const avgRetail=retailCount?weightedRetail/retailCount:0;
  $('#avgPurchase').textContent=money(avg);
  $('#retailPremium').textContent=(avgRetail?(avgRetail/Math.max(avg,1)-1)*100:0).toFixed(1)+'%';
  $('#bestSaving').textContent=money(best.saving);
  $('#bestSavingItem').textContent=best.item==='—'?'per kg':'per kg · '+best.item;
  $('#itemsTracked').textContent=new Set(rows.map(p=>p.product)).size;
}

function renderTable(rows){
  const latest=new Map();
  rows.forEach(p=>{if(!latest.has(p.product))latest.set(p.product,p);});
  let html='';
  latest.forEach(p=>{
    const item=produce.find(x=>x.name===p.product)||produce[0];
    const mp=marketPrices(item);const diff=p.price-mp.apmc;
    html+=`<tr><td><div class="produce-cell"><span class="produce-avatar">${item.emoji}</span><div><strong>${item.name}</strong><small>${item.category} · ${formatDate(p.date)}</small></div></div></td><td><strong>${money(p.price)}</strong><small>/kg</small></td><td>${money(mp.retail)}<small>/kg</small></td><td>${money(mp.apmc)}<small>/kg</small></td><td><span class="difference ${diff<=0?'good':'bad'}">${diff<=0?'':'+'}${money(diff)}</span></td></tr>`;
  });
  $('#priceTable').innerHTML=html||'<tr><td colspan="5">No matching produce found.</td></tr>';
}

function renderBasket(){
  const todayRows=purchases.filter(p=>p.date===isoDate(0)).slice(0,5);
  const basket=todayRows.length?todayRows:purchases.slice(0,4);
  $('#basketList').innerHTML=basket.map(p=>{const item=produce.find(x=>x.name===p.product);return `<div class="basket-item"><div class="basket-thumb">${item?.emoji||'🥬'}</div><div><strong>${p.product}</strong><small>${p.qty} kg · ${p.shop||'Market'}</small></div><span class="price">${money(p.price*p.qty)}</span></div>`}).join('')||'<p class="basket-empty">No purchases yet.<br>Add one to start your basket.</p>';
  $('#basketTotal').textContent=money(basket.reduce((s,p)=>s+p.price*p.qty,0));
}

function renderChart(productName){
  const svg=$('#priceChart');const width=700,height=240,pad={l:42,r:12,t:12,b:28};
  const item=produce.find(p=>p.name===productName)||produce[0];
  let rows=purchases.filter(p=>p.product===item.name).sort((a,b)=>a.date.localeCompare(b.date)).slice(-10);
  if(!rows.length)rows=[0,1,2,3,4,5].map(i=>({date:isoDate(-i*2),price:40})).reverse();
  const mp=marketPrices(item); const vals=[...rows.map(r=>r.price),mp.retail,mp.apmc];
  let min=Math.floor(Math.min(...vals)*.9/10)*10,max=Math.ceil(Math.max(...vals)*1.08/10)*10;if(max===min)max+=10;
  const x=i=>pad.l+i*(width-pad.l-pad.r)/Math.max(rows.length-1,1);const y=v=>pad.t+(max-v)*(height-pad.t-pad.b)/(max-min);
  let out=`<defs><linearGradient id="areaFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#207a5a" stop-opacity=".18"/><stop offset="1" stop-color="#207a5a" stop-opacity="0"/></linearGradient></defs>`;
  for(let i=0;i<5;i++){const v=min+(max-min)*i/4;const yy=y(v);out+=`<line x1="${pad.l}" y1="${yy}" x2="${width-pad.r}" y2="${yy}" stroke="#e8ede9" stroke-width="1"/><text x="${pad.l-9}" y="${yy+3}" text-anchor="end" fill="#8b978f" font-size="9">₹${Math.round(v)}</text>`;}
  const points=rows.map((r,i)=>`${x(i)},${y(r.price)}`).join(' ');const area=`${pad.l},${height-pad.b} ${points} ${x(rows.length-1)},${height-pad.b}`;
  out+=`<polygon points="${area}" fill="url(#areaFill)"/><polyline points="${points}" fill="none" stroke="#207a5a" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>`;
  const retailY=y(mp.retail),apmcY=y(mp.apmc);out+=`<line x1="${pad.l}" y1="${retailY}" x2="${width-pad.r}" y2="${retailY}" stroke="#d79b38" stroke-width="1.5" stroke-dasharray="5 5"/><line x1="${pad.l}" y1="${apmcY}" x2="${width-pad.r}" y2="${apmcY}" stroke="#9aa69f" stroke-width="1.5" stroke-dasharray="3 5"/>`;
  rows.forEach((r,i)=>{if(i%Math.ceil(rows.length/5)===0||i===rows.length-1){out+=`<text x="${x(i)}" y="${height-7}" text-anchor="middle" fill="#8b978f" font-size="9">${formatDate(r.date)}</text>`;}out+=`<circle cx="${x(i)}" cy="${y(r.price)}" r="3" fill="#fff" stroke="#207a5a" stroke-width="2"/>`;});
  svg.setAttribute('viewBox',`0 0 ${width} ${height}`);svg.innerHTML=out;
}

function categoryLabel(category){
  return category==='Vegetable'?'Vegetables':category==='Fruit'?'Fruits':category==='Egg'?'Eggs':category+'s';
}

function renderCatalogue(){
  const container=$('#produceCatalogue');
  if(!container)return;
  const activeCategory=$('#categoryFilter').value;
  const search=$('#searchInput').value.trim().toLowerCase();
  const groups=[...new Set(produce.map(p=>p.category))];
  container.innerHTML=groups.map(category=>{
    const items=produce.filter(p=>p.category===category&&(!search||p.name.toLowerCase().includes(search))&&(activeCategory==='all'||activeCategory===category));
    if(!items.length)return '';
    return `<div class="catalogue-group"><div class="catalogue-title"><strong>${categoryLabel(category)}</strong><span>${items.length} items</span></div><div class="catalogue-items">${items.map(p=>{const row=purchases.find(x=>x.product===p.name);const mp=marketPrices(p);const unit=p.unit||'kg';return `<button class="catalogue-item" type="button" data-product="${p.name}"><span>${p.emoji}</span><div><strong>${p.name}</strong><small>${row?money(row.price):money(mp.retail)} / ${unit}</small></div></button>`}).join('')}</div></div>`;
  }).join('')||'<p class="basket-empty">No produce matches your filters.</p>';
  container.querySelectorAll('.catalogue-item').forEach(button=>button.addEventListener('click',()=>{$('#chartProduct').value=button.dataset.product;renderChart(button.dataset.product);document.querySelector('.chart-panel')?.scrollIntoView({behavior:'smooth'});}));
}

function populate(){
  const chart=$('#chartProduct'),purchase=$('#purchaseProduct'),category=$('#categoryFilter');
  chart.replaceChildren();purchase.replaceChildren();
  const categories=[...new Set(produce.map(p=>p.category))];
  categories.forEach(c=>category.add(new Option(categoryLabel(c),c)));
  categories.forEach(c=>{
    const optgroup=document.createElement('optgroup');
    optgroup.label=categoryLabel(c);
    produce.filter(p=>p.category===c).forEach(p=>{optgroup.append(new Option(p.name,p.name));});
    chart.append(optgroup);
  });
  categories.forEach(c=>{
    const optgroup=document.createElement('optgroup');
    optgroup.label=categoryLabel(c);
    produce.filter(p=>p.category===c).forEach(p=>{optgroup.append(new Option(`${p.emoji} ${p.name}`,p.name));});
    purchase.append(optgroup);
  });
  $('#purchaseDate').value=isoDate(0);$('#todayLabel').textContent=today.toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long'});
}

function render(){const rows=filteredPurchases();renderStats(rows);renderTable(rows);renderBasket();renderChart($('#chartProduct').value||produce[0].name);renderCatalogue();}

function openDrawer(){const d=$('#purchaseDrawer'),o=$('#overlay');d.classList.add('open');o.classList.add('show');d.setAttribute('aria-hidden','false');$('#purchasePrice').focus();}
function closeDrawer(){const d=$('#purchaseDrawer'),o=$('#overlay');d.classList.remove('open');o.classList.remove('show');d.setAttribute('aria-hidden','true');}
function toast(message){const t=$('#toast');t.textContent=message;t.classList.add('show');setTimeout(()=>t.classList.remove('show'),2200);}

$('#searchInput').addEventListener('input',()=>{render();renderCatalogue();});
$('#categoryFilter').addEventListener('change',()=>{render();renderCatalogue();});
$('#periodFilter').addEventListener('change',render);$('#chartProduct').addEventListener('change',()=>renderChart($('#chartProduct').value));
$('#addPurchaseBtn').addEventListener('click',openDrawer);$('#closeDrawer').addEventListener('click',closeDrawer);$('#overlay').addEventListener('click',closeDrawer);
$('#menuBtn').addEventListener('click',()=>$('#sidebar').classList.toggle('open'));
$('#themeToggle').addEventListener('click',()=>{document.body.classList.toggle('dark');localStorage.setItem('smart-grocery-theme',document.body.classList.contains('dark')?'dark':'light');});

$('#purchaseForm').addEventListener('submit',e=>{e.preventDefault();const name=$('#purchaseProduct').value;const item=produce.find(p=>p.name===name);purchases.unshift({id:crypto.randomUUID?crypto.randomUUID():Date.now().toString(),product:name,category:item.category,date:$('#purchaseDate').value,qty:Number($('#purchaseQty').value),price:Number($('#purchasePrice').value),shop:$('#purchaseShop').value.trim()||'Horamavu market'});save();render();closeDrawer();e.target.reset();$('#purchaseDate').value=isoDate(0);$('#purchaseQty').value='1';toast('Purchase saved');});

$('#clearBasket').addEventListener('click',()=>{const todayKey=isoDate(0);purchases=purchases.filter(p=>p.date!==todayKey);save();renderBasket();toast('Today’s basket cleared');});

$('#exportBtn').addEventListener('click',()=>{const rows=filteredPurchases();if(!rows.length){toast('No data to export');return;}const lines=[['Date','Produce','Category','Quantity (kg)','Price per kg','Shop'],...rows.map(p=>[p.date,p.product,p.category,p.qty,p.price,p.shop||''])];const csv=lines.map(r=>r.map(v=>`"${String(v).replaceAll('"','""')}"`).join(',')).join('\n');const csvUrl=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));const a=document.createElement('a');a.href=csvUrl;a.download=`smart-grocery-prices-${isoDate(0)}.csv`;a.click();URL.revokeObjectURL(csvUrl);toast('CSV exported');});

document.querySelectorAll('.nav-item').forEach(btn=>btn.addEventListener('click',()=>{document.querySelectorAll('.nav-item').forEach(b=>b.classList.remove('active'));btn.classList.add('active');$('#sidebar').classList.remove('open');const view=btn.dataset.view;if(view==='baskets')document.querySelector('.basket-panel')?.scrollIntoView({behavior:'smooth'});else if(view==='prices')document.querySelector('.table-panel')?.scrollIntoView({behavior:'smooth'});else window.scrollTo({top:0,behavior:'smooth'});}));

async function loadMasterProducts(){
  try{
    const response=await fetch('./assets/products.json',{cache:'no-store'});
    if(!response.ok)throw new Error(`Unable to load master catalogue: ${response.status}`);
    const master=await response.json();
    const loaded=Array.isArray(master.products)?master.products:[];
    const unique=new Map();
    loaded.forEach(product=>{
      const key=normalizeName(product.name);
      if(!unique.has(key))unique.set(key,product);
      else{const existing=unique.get(key);existing.aliases=[...(new Set([...(existing.aliases||[]),...(product.aliases||[]),product.name]) )];}
    });
    produce=[...unique.values()].map(product=>({...product,aliases:[...(product.aliases||[]),product.name]}));
    productSource=master.source||productSource;
  }catch(error){
    console.warn(error);
    produce=[
      {name:'Tomato',category:'Vegetable',emoji:'🍅',retail:32,apmc:24},
      {name:'Onion',category:'Vegetable',emoji:'🧅',retail:40,apmc:28},
      {name:'Potato',category:'Vegetable',emoji:'🥔',retail:32,apmc:22},
      {name:'Banana',category:'Fruit',emoji:'🍌',retail:56,apmc:42},
      {name:'Apple',category:'Fruit',emoji:'🍎',retail:180,apmc:130},
      {name:'Sweet Potato',category:'Vegetable',emoji:'🍠',retail:54,apmc:38,unit:'kg'},
      {name:'Egg',category:'Egg',emoji:'🥚',retail:84,apmc:72,unit:'dozen'}
    ];
  }
}

async function initializeApp(){
  await loadMasterProducts();
  purchases=loadPurchases();
  const savedTheme=localStorage.getItem('smart-grocery-theme')||localStorage.getItem('sabzi-theme');
  if(savedTheme==='dark')document.body.classList.add('dark');
  populate();
  render();
}

initializeApp();

function normalizeName(value){
  return String(value||'').toLowerCase().replace(/[^a-z0-9]+/g,'').trim();
}

function canonicalProductName(value){
  const wanted=normalizeName(value);
  const match=produce.find(p=>normalizeName(p.name)===wanted||(p.aliases||[]).some(alias=>normalizeName(alias)===wanted));
  return match?match.name:String(value||'').trim();
}
