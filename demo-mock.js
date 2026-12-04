/* In-browser demo backend for the Crusto admin dashboard.
   Nothing leaves the device: it serves a snapshot of seeded data and applies
   receive / transfer / adjust in memory so the screens are clickable. */
(function(){
  var D = window.__DEMO_DATA__;
  var S = JSON.parse(JSON.stringify(D));
  var newId = 9000;
  function localNow(){
    return new Intl.DateTimeFormat('sv-SE',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date());
  }
  function dcLoc(){ return S.live.locations.filter(function(l){return l.kind==='dc';})[0]; }
  function machineLoc(id){ return S.live.locations.filter(function(l){return String(l.machine_id)===String(id);})[0]; }
  function prod(id){ for(var i=0;i<S.live.products.length;i++) if(S.live.products[i].id===id) return S.live.products[i]; return null; }
  function row(lid,pid){
    for(var i=0;i<S.live.stock.length;i++){var s=S.live.stock[i];if(s.location_id===lid&&s.product_id===pid)return s;}
    var n={location_id:lid,product_id:pid,qty:0,low_threshold:5,target_qty:30,updated_at:localNow()};
    S.live.stock.push(n); return n;
  }

  /* ---- v3: batches, expiry, purchase orders, menu availability ---- */
  function cairoToday(){return new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());}
  function dayNum(s){var a=String(s).slice(0,10).split('-');return Math.round(Date.UTC(+a[0],+a[1]-1,+a[2])/86400000);}
  function addDays(s,n){var d=new Date((dayNum(s)+n)*86400000);return d.toISOString().slice(0,10);}
  var TODAY=cairoToday(), SHIFT=dayNum(TODAY)-dayNum(S.snapshot_today||TODAY);
  function shift(d){return d?addDays(d,SHIFT):d;}
  S.batches=(S.batches||[]).map(function(b){b.expiry_date=shift(b.expiry_date);return b;});
  (S.pos.orders||[]).forEach(function(o){o.expected_at=shift(o.expected_at);});
  S.pos.today=TODAY;
  function locName(id){var l=S.live.locations.filter(function(x){return x.id===id;})[0];return l?l.name:'';}
  function batchesOf(lid,pid){return S.batches.filter(function(b){return b.location_id===lid&&b.product_id===pid&&b.qty>0;});}
  function sellable(lid,pid){return batchesOf(lid,pid).reduce(function(a,b){return a+((b.expiry_date&&b.expiry_date<TODAY)?0:b.qty);},0);}
  function syncRow(lid,pid){var s=row(lid,pid);s.qty=batchesOf(lid,pid).reduce(function(a,b){return a+b.qty;},0);s.updated_at=localNow();}
  function putBatch(lid,pid,qty,no,exp,extra){
    var f=S.batches.filter(function(b){return b.location_id===lid&&b.product_id===pid&&b.batch_no===no&&b.expiry_date===exp;})[0];
    if(f){f.qty+=qty;}else{var p=prod(pid)||{};S.batches.push({id:newId++,location_id:lid,product_id:pid,batch_no:no,qty:qty,expiry_date:exp||null,unit_cost_cents:p.unit_cost_cents||0,received_at:localNow()});}
    syncRow(lid,pid);
  }
  function takeBatches(lid,pid,qty){
    var list=batchesOf(lid,pid).sort(function(a,b){
      var ea=a.expiry_date&&a.expiry_date<TODAY, eb=b.expiry_date&&b.expiry_date<TODAY;
      if(ea!==eb)return ea?1:-1;
      if(!a.expiry_date!==!b.expiry_date)return a.expiry_date?-1:1;
      return String(a.expiry_date).localeCompare(String(b.expiry_date))||a.id-b.id;});
    var moved=[],left=qty;
    list.forEach(function(b){if(left<=0)return;var t=Math.min(b.qty,left);b.qty-=t;left-=t;moved.push({batch_no:b.batch_no,expiry_date:b.expiry_date,qty:t});});
    syncRow(lid,pid);return moved;
  }
  function defaultExpiry(pid){var p=prod(pid)||{};return p.shelf_life_days?addDays(TODAY,p.shelf_life_days):null;}
  function stockRows(){
    return S.live.stock.map(function(s){
      var bs=batchesOf(s.location_id,s.product_id), exp=0, next=null;
      bs.forEach(function(b){if(b.expiry_date&&b.expiry_date<TODAY)exp+=b.qty;else if(b.expiry_date&&(!next||b.expiry_date<next))next=b.expiry_date;});
      var o={};Object.keys(s).forEach(function(k){o[k]=s[k];});
      o.expired_qty=exp;o.sellable_qty=s.qty-exp;o.next_expiry=next;return o;});
  }
  function incoming(){
    var out=[];(S.pos.orders||[]).forEach(function(o){if(o.status!=='ordered'&&o.status!=='partial')return;
      o.items.forEach(function(i){var left=i.qty_ordered-i.qty_received;if(left>0)out.push({product_id:i.product_id,qty:left,expected_at:o.expected_at});});});
    return out;
  }
  function expiryInfo(days){
    var soonTo=addDays(TODAY,days), ex=[],so=[];
    S.batches.forEach(function(b){
      if(b.qty<=0||!b.expiry_date||b.expiry_date>soonTo)return;
      var p=prod(b.product_id)||{};
      var r={};Object.keys(b).forEach(function(k){r[k]=b[k];});
      r.product_name=p.name_ar;r.sku=p.sku;r.location_name=locName(b.location_id);r.days_left=dayNum(b.expiry_date)-dayNum(TODAY);
      if(b.expiry_date<TODAY){r.state='expired';ex.push(r);}else{r.state=r.days_left<=3?'soon':'soon';so.push(r);}
    });
    var key=function(a,b){return String(a.expiry_date).localeCompare(String(b.expiry_date))||a.id-b.id;};
    ex.sort(key);so.sort(key);
    var sum=function(l,f){return l.reduce(function(a,b){return a+f(b);},0);};
    return {today:TODAY,days:days,expired:ex,soon:so,expired_qty:sum(ex,function(b){return b.qty;}),soon_qty:sum(so,function(b){return b.qty;}),
      expired_value_cents:sum(ex,function(b){return b.qty*(b.unit_cost_cents||0);}),soon_value_cents:sum(so,function(b){return b.qty*(b.unit_cost_cents||0);})};
  }
  function menuAvail(it,ml){
    var missing=[];
    it.recipe.forEach(function(r){if(sellable(ml.id,r.product_id)<r.qty)missing.push({product_id:r.product_id,name_ar:r.name_ar,name_en:r.name_en});});
    return missing;
  }
  function adminMenu(){
    var mls=S.live.locations.filter(function(l){return l.kind==='machine';});
    S.pzState=S.pzState||{};
    var st=function(pz){return S.pzState[pz]||(S.pzState[pz]={active:1,archived_at:null});};
    var items=S.menu.items.filter(function(it){return st(it.pizza_id).active;}).map(function(it){
      var av=mls.map(function(ml){
        var mi=menuAvail(it,ml), mp=mpRow(ml.machine_id,it.product_id);
        var on=!mp||(!!mp.active&&!mp.archived_at);
        return {machine_id:ml.machine_id,machine_name:ml.name,available:!!(it.sellable&&on&&!mi.length),sold_out:!!(it.sellable&&on&&mi.length),missing:mi,max_portions:null,
          machine_on:on,machine_archived:!!(mp&&mp.archived_at)};});
      var o={};Object.keys(it).forEach(function(k){o[k]=it[k];});
      o.availability=av;o.sold_out_machines=av.filter(function(a){return a.sold_out;}).length;return o;});
    var archived=S.menu.items.filter(function(it){return !st(it.pizza_id).active;}).map(function(it){
      return {pizza_id:it.pizza_id,product_id:it.product_id,name_ar:it.name_ar,name_en:it.name_en,archived_at:st(it.pizza_id).archived_at};});
    var comps=S.live.products.filter(function(p){return p.kind!=='menu'&&p.sku!=='PKG-BOX'&&p.sku!=='DOUGH-BASE';}).map(function(p){
      return {id:p.id,name_ar:p.name_ar,name_en:p.name_en,unit:p.unit,cat_code:p.cat_code,cat_ar:p.cat_ar};});
    return {sizes:S.menu.sizes,machines:S.menu.machines,items:items,archived:archived,addons:S.menu.addons,components:comps,
      totals:{items:items.length,for_sale:items.filter(function(i){return i.sellable;}).length,
        sold_out_cells:items.reduce(function(a,i){return a+i.sold_out_machines;},0),
        fully_sold_out:items.filter(function(i){return i.sellable&&mls.length&&i.sold_out_machines===mls.length;}).length}};
  }
  function mpRow(mid,pid){
    S.mp=S.mp||{};
    return S.mp[mid+':'+pid]||null;
  }
  function setMp(mid,pid,active,arch){
    S.mp=S.mp||{};
    S.mp[mid+':'+pid]={active:active?1:0,archived_at:arch||null};
  }
  function statusRows(){
    var out=[];
    S.live.products.forEach(function(p){
      var mi=S.menu.items.filter(function(x){return x.product_id===p.id;})[0];
      var stt=p.archived_at?'archived':(p.kind==='menu'&&mi&&!mi.sellable?'inactive':'active');
      out.push({product_id:p.id,sku:p.sku,name_ar:p.name_ar,name_en:p.name_en,kind:p.kind,category:p.cat_code,active:p.archived_at?0:1,
        archived_at:p.archived_at||null,sellable:mi?!!mi.sellable:1,status:stt});
    });
    return out.sort(function(a,b){return String(a.kind).localeCompare(String(b.kind))||a.product_id-b.product_id;});
  }
  function ageOf(bd){if(!bd)return null;var a=String(bd).split('-'),t=TODAY.split('-');var n=(+t[0])-(+a[0]);if((+t[1])<(+a[1])||((+t[1])===(+a[1])&&(+t[2])<(+a[2])))n--;return n;}
  function custRow(c){var o={};Object.keys(c).forEach(function(k){o[k]=c[k];});o.age=ageOf(c.birth_date);return o;}
  function poView(o){
    var open=o.status==='ordered'||o.status==='partial';
    var d=o.expected_at?dayNum(o.expected_at)-dayNum(TODAY):null;
    var r={};Object.keys(o).forEach(function(k){r[k]=o[k];});
    var wh=(S.settings.warehouses||[])[0]||{};
    r.warehouse_name=r.warehouse_name||wh.name_ar||null;r.deliver_to=r.deliver_to||'warehouse';r.receipts=r.receipts||[];
    r.date=String(o.ordered_at||'').slice(0,10);r.value_cents=o.total_cents;
    r.open=open;r.overdue=open&&d!==null&&d<0;r.days_to_expected=open?d:null;
    r.qty_ordered=o.items.reduce(function(a,i){return a+i.qty_ordered;},0);r.qty_received=o.items.reduce(function(a,i){return a+i.qty_received;},0);
    return r;
  }
  function poFind(id){var o=S.pos.orders.filter(function(x){return x.id===id;})[0];if(!o)throw new Error('purchase order not found');return o;}
  function totals(){
    var dc=dcLoc(), dcV=0,mV=0,low=0,out=0;
    S.live.stock.forEach(function(s){
      var p=prod(s.product_id), v=(s.qty||0)*((p&&p.unit_cost_cents)||0);
      if(dc&&s.location_id===dc.id)dcV+=v; else mV+=v;
      if(s.qty<=0)out++; else if(s.qty<=(s.low_threshold||0))low++;
    });
    var ex=0,exb=0,soonb=0,soonTo=addDays(TODAY,7);
    S.batches.forEach(function(b){if(b.qty<=0||!b.expiry_date)return;if(b.expiry_date<TODAY){ex+=b.qty;exb++;}else if(b.expiry_date<=soonTo)soonb++;});
    return {expired_qty:ex,expired_batches:exb,expiring_soon_batches:soonb,skus:S.live.products.filter(function(p){return p.kind!=='menu';}).length,dc_value_cents:dcV,machine_value_cents:mV,low:low,out:out,
      machines_online:S.live.locations.filter(function(l){return l.kind==='machine';}).length,
      machines_total:S.live.locations.filter(function(l){return l.kind==='machine';}).length};
  }
  function pushMovement(m){
    var t=localNow();
    S.movements.unshift({id:newId++,at:t.replace(' ','T')+'Z',at_local:t,product_id:m.product_id,from_location_id:m.from||null,to_location_id:m.to||null,
      qty:m.qty,kind:m.kind,ref_type:'demo',ref_id:null,actor:'demo',
      product_name:(prod(m.product_id)||{}).name_ar,from_name:m.from?(S.live.locations.filter(function(l){return l.id===m.from;})[0]||{}).name:null,
      to_name:m.to?(S.live.locations.filter(function(l){return l.id===m.to;})[0]||{}).name:null});
  }
  function restock(){
    var dc=dcLoc(), out=[];
    S.live.stock.forEach(function(s){
      var l=S.live.locations.filter(function(x){return x.id===s.location_id;})[0];
      var p=prod(s.product_id);
      if(!l||l.kind!=='machine'||!p||p.kind==='menu')return;
      if(s.qty>=(s.target_qty||0))return;
      out.push({location_id:s.location_id,machine_id:l.machine_id,machine_name:l.name,product_id:s.product_id,product_name:p.name_ar,cat_ar:p.cat_ar,
        qty:s.qty,low_threshold:s.low_threshold,target_qty:s.target_qty,need:Math.max(0,s.target_qty-s.qty),dc_available:(row(dc.id,s.product_id).qty||0)});
    });
    out.sort(function(a,b){return a.machine_id-b.machine_id||b.need-a.need;});
    var by={};
    out.forEach(function(s){var k=s.machine_id;by[k]=by[k]||{machine_id:k,machine_name:s.machine_name,items:0,total_need:0,dc_short:0};by[k].items++;by[k].total_need+=s.need;if(s.dc_available<s.need)by[k].dc_short++;});
    return {generated_at:localNow(),generated_at_local:localNow(),suggestions:out,machines:Object.keys(by).map(function(k){return by[k];})};
  }
  function summary(days){
    var since=Date.now()-days*86400000, daily={}, top={}, bym={};
    S.orders.forEach(function(o){
      if(o.created_epoch<since)return;
      var d=String(o.created_at_local).slice(0,10);
      daily[d]=daily[d]||{day:d,orders:0,revenue_cents:0,items:0};
      daily[d].orders++;daily[d].revenue_cents+=o.total_cents;daily[d].items+=o.items_count;
      var m=o.machine_id;bym[m]=bym[m]||{machine_id:m,name:o.machine_name,orders:0,revenue_cents:0};bym[m].orders++;bym[m].revenue_cents+=o.total_cents;
      (S.orderItems[o.id]||[]).forEach(function(i){
        var k=i.product_id||i.product_name;top[k]=top[k]||{product_id:i.product_id,name:i.product_name,qty:0,revenue_cents:0};
        top[k].qty+=i.qty;top[k].revenue_cents+=i.line_total_cents;
      });
    });
    var today=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    var t=daily[today]||{orders:0,revenue_cents:0};
    return {days:days,daily:Object.keys(daily).sort().map(function(k){return daily[k];}),
      top_products:Object.keys(top).map(function(k){return top[k];}).sort(function(a,b){return b.qty-a.qty;}).slice(0,8),
      by_machine:Object.keys(bym).map(function(k){return bym[k];}),today:{orders:t.orders,revenue_cents:t.revenue_cents}};
  }
  function machines(){
    return S.live.locations.filter(function(l){return l.kind==='machine';}).map(function(l){
      var items=0,low=0,out=0,val=0,last=null;
      S.live.stock.forEach(function(s){
        if(s.location_id!==l.id)return;var p=prod(s.product_id);
        items++; if(s.qty<=0)out++; else if(s.qty<=s.low_threshold)low++;
        val+=s.qty*((p&&p.unit_cost_cents)||0);
      });
      S.movements.forEach(function(m){if(!last&&(m.from_location_id===l.id||m.to_location_id===l.id))last=m.at_local;});
      return {id:l.machine_id,name:l.name,location:(S.machines.filter(function(x){return x.id===l.machine_id;})[0]||{}).location||'',
        status:'online',stock_location_id:l.id,items:items,out:out,low:low,value_cents:val,last_movement_at:last};
    });
  }
  function handle(path,opts){
    var method=(opts&&opts.method)||'GET';
    var body=null;
    if(opts&&opts.body) body=typeof opts.body==='string'?JSON.parse(opts.body):opts.body;
    var parts=path.split('?'), p=parts[0], qs=parts[1]||'', q={};
    qs.split('&').filter(Boolean).forEach(function(kv){var a=kv.split('=');q[a[0]]=decodeURIComponent(a[1]||'');});
    if(p.indexOf('/api/auth/login')===0) return {token:'demo-token',user:{name:'ديمو',role:'admin'}};
    if(p.indexOf('/api/admin')!==0) throw new Error('not in demo');
    var r=p.slice('/api/admin'.length);
    if(r==='/inventory/live') return {generated_at:new Date().toISOString(),generated_at_local:localNow(),locations:S.live.locations,products:S.live.products,stock:stockRows(),incoming:incoming(),today:TODAY,totals:totals()};
    if(r==='/inventory/restock') return restock();
    if(r==='/inventory/receive'&&method==='POST'){
      var dc=dcLoc();
      (body.items||[]).forEach(function(it){putBatch(dc.id,it.product_id,it.qty,it.batch_no||('RCV-'+TODAY.replace(/-/g,'').slice(2)+'-'+(newId%1000)),it.expiry_date||defaultExpiry(it.product_id));pushMovement({product_id:it.product_id,to:dc.id,qty:it.qty,kind:'receive'});});
      return {ok:true,po_id:newId++,received:body.items};
    }
    if(r==='/inventory/transfer'&&method==='POST'){
      var dc2=dcLoc(),ml=machineLoc(body.machine_id);
      (body.items||[]).forEach(function(it){
        var s=row(dc2.id,it.product_id);
        if(s.qty<it.qty)throw new Error('مش كفاية في المستودع: '+(prod(it.product_id)||{}).name_ar);
        takeBatches(dc2.id,it.product_id,it.qty).forEach(function(mv){putBatch(ml.id,it.product_id,mv.qty,mv.batch_no,mv.expiry_date);});
        pushMovement({product_id:it.product_id,from:dc2.id,to:ml.id,qty:it.qty,kind:'transfer'});
      });
      return {ok:true,moved:body.items};
    }
    if(r==='/inventory/adjust'&&method==='POST'){
      var s3=row(body.location_id,body.product_id);
      var delta=body.kind==='count'?body.qty-s3.qty:body.qty;
      if(delta<0)takeBatches(body.location_id,body.product_id,-delta);else if(delta>0)putBatch(body.location_id,body.product_id,delta,'ADJ-'+TODAY.replace(/-/g,'').slice(2),defaultExpiry(body.product_id));
      pushMovement({product_id:body.product_id,from:delta<0?body.location_id:null,to:delta>0?body.location_id:null,qty:Math.abs(delta),kind:body.kind});
      return {ok:true,qty:s3.qty};
    }
    if(r.indexOf('/sales/orders/')===0){
      var id=+r.split('/')[3];
      var o=S.orders.filter(function(x){return x.id===id;})[0];
      if(!o)throw new Error('مفيش الأوردر ده');
      return {order:o,items:S.orderItems[id]||[]};
    }
    if(r==='/sales/orders'){
      var list=S.orders.slice();
      if(q.range==='today'){
        var today=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
        list=list.filter(function(o){return String(o.created_at_local).slice(0,10)===today;});
      } else if(q.range==='7'||q.range==='30'){
        var since=Date.now()-(+q.range)*86400000;
        list=list.filter(function(o){return o.created_epoch>=since;});
      }
      if(q.machine_id)list=list.filter(function(o){return String(o.machine_id)===String(q.machine_id);});
      if(q.q)list=list.filter(function(o){return (o.customer_name||'').indexOf(q.q)>=0||(o.order_no||'').indexOf(q.q)>=0||(o.customer_phone||'').indexOf(q.q)>=0;});
      var sum=list.reduce(function(a,b){return a+b.total_cents;},0);
      return {total:list.length,sum_cents:sum,limit:+(q.limit||100),offset:0,orders:list.slice(0,+(q.limit||100))};
    }
    if(r==='/sales/summary') return summary(+(q.days||7));
    if(r==='/catalog'){
      var cc={};Object.keys(S.catalog).forEach(function(k){cc[k]=S.catalog[k];});
      cc.archived=S.catalog.products.filter(function(x){return !!x.archived_at;});
      cc.products=S.catalog.products.filter(function(x){return !x.archived_at;});
      return cc;
    }
    if(r==='/catalog/products'&&method==='POST'){
      var cat=S.catalog.categories.filter(function(c){return c.code===body.category_code;})[0]||{};
      var brand=S.catalog.brands.filter(function(b){return b.name===body.brand_name;})[0];
      var pid=Math.max.apply(null,S.live.products.map(function(x){return x.id;}))+1;
      S.live.products.push({id:pid,sku:null,name_ar:body.name_ar,name_en:body.name_en,cat_code:body.category_code,cat_ar:cat.name_ar,
        brand:body.brand_name||null,kind:body.kind||'ingredient',unit:body.unit||'piece',unit_cost_cents:body.unit_cost_cents||0,
        reorder_point:body.reorder_point||20,shelf_life_days:null,storage:'ambient'});
      S.catalog.products.push(S.live.products[S.live.products.length-1]);
      var dc3=dcLoc();row(dc3.id,pid);
      return {ok:true,id:pid};
    }

    if(r==='/menu'&&method==='GET') return adminMenu();
    if(r.indexOf('/menu/')===0&&method==='PUT'){
      var pzid=+r.split('/')[2], it2=S.menu.items.filter(function(x){return x.pizza_id===pzid;})[0];
      if(!it2)throw new Error('pizza not found');
      if(body.prices){Object.keys(body.prices).forEach(function(sid){var c=body.prices[sid];
        if(!(c>=100&&c<=1000000&&Math.round(c)===c))throw new Error('price must be a whole number of piastres between 100 (1 EGP) and 1000000');it2.prices[sid]=c;});}
      if(body.sellable!=null)it2.sellable=!!body.sellable;
      return {ok:true,item:adminMenu().items.filter(function(x){return x.pizza_id===pzid;})[0]};
    }
    if(r.indexOf('/ingredients/')===0&&method==='PUT'){
      var iid=+r.split('/')[2], ad=(S.menu.addons||[]).filter(function(x){return x.id===iid;})[0];
      if(!ad)throw new Error('add-on not found');
      var c2=body.extra_price_cents;
      if(!(c2>=0&&c2<=1000000&&Math.round(c2)===c2))throw new Error('price must be a whole number of piastres between 0 and 1000000');
      ad.extra_price_cents=c2;
      if(body.name_ar!=null)ad.name_ar=String(body.name_ar).trim();
      if(body.name_en!=null)ad.name_en=String(body.name_en).trim();
      return {ok:true,addon:ad};
    }
    if(r==='/products/status'){
      var rows=statusRows(), counts={};
      rows.forEach(function(x){counts[x.status]=(counts[x.status]||0)+1;});
      return {products:rows,counts:counts};
    }
    if(r==='/machine-products'){
      var mid=q.machine_id?+q.machine_id:null, out2=[];
      statusRows().forEach(function(p){
        if(p.kind!=='menu')return;
        S.menu.machines.forEach(function(mc){
          if(mid&&mc.id!==mid)return;
          var mp=mpRow(mc.id,p.product_id), on=!mp||(!!mp.active&&!mp.archived_at);
          var ms=p.status!=='active'?p.status:(mp&&mp.archived_at?'archived':(!on?'inactive':'active'));
          out2.push({machine_id:mc.id,machine_name:mc.name,product_id:p.product_id,name_ar:p.name_ar,name_en:p.name_en,
            machine_active:on?1:0,machine_archived_at:mp?mp.archived_at:null,product_status:p.status,machine_status:ms,
            on_sale:(p.status==='active'&&on)?1:0});
        });
      });
      return {machine_id:mid,rows:out2};
    }
    if(r==='/menu'&&method==='POST'){
      if(!body.name_ar)throw new Error('name_ar required');
      if(!body.components||!body.components.length)throw new Error('components required');
      var szs=S.menu.sizes, pr={};
      szs.forEach(function(sz){var c=body.prices&&body.prices[sz.id];if(!(c>=100&&c<=1000000))throw new Error('a valid price is required for every size');pr[sz.id]=c;});
      var pid2=Math.max.apply(null,S.live.products.map(function(x){return x.id;}))+1;
      var pzid2=Math.max.apply(null,S.menu.items.map(function(x){return x.pizza_id;}).concat([0]))+1;
      var rec=body.components.map(function(c){
        var p=prod(c.product_id)||{};
        return {product_id:c.product_id,qty:c.qty||1,name_ar:p.name_ar,name_en:p.name_en,cat_code:p.cat_code,cat_ar:p.cat_ar,unit:p.unit};
      });
      var base=prod(11); if(base)rec.unshift({product_id:11,qty:1,name_ar:base.name_ar,name_en:base.name_en,cat_code:base.cat_code,cat_ar:base.cat_ar,unit:base.unit});
      var box=prod(12); if(box)rec.push({product_id:12,qty:1,name_ar:box.name_ar,name_en:box.name_en,cat_code:box.cat_code,cat_ar:box.cat_ar,unit:box.unit});
      S.live.products.push({id:pid2,sku:null,name_ar:body.name_ar,name_en:body.name_en||null,cat_code:'menu',cat_ar:'منيو',brand:null,kind:'menu',unit:'piece',unit_cost_cents:0,reorder_point:0,shelf_life_days:null,storage:'ambient'});
      S.menu.items.push({menu_item_id:Math.max.apply(null,S.menu.items.map(function(x){return x.menu_item_id;}))+1,pizza_id:pzid2,product_id:pid2,
        name_ar:body.name_ar,name_en:body.name_en||null,sellable:body.sellable!==false,active:true,sort:pzid2,prices:pr,recipe:rec});
      S.pzState[pzid2]={active:1,archived_at:null};
      return {ok:true,pizza_id:pzid2,item:adminMenu().items.filter(function(x){return x.pizza_id===pzid2;})[0]};
    }
    if(r.indexOf('/menu/')===0&&/\/menu\/\d+\/(activation|archive|restore)$/.test(r)){
      var seg2=r.split('/'), pzid3=+seg2[2], act=seg2[3];
      var it3=S.menu.items.filter(function(x){return x.pizza_id===pzid3;})[0];
      if(!it3)throw new Error('pizza not found');
      S.pzState=S.pzState||{};var ps=S.pzState[pzid3]||(S.pzState[pzid3]={active:1,archived_at:null});
      var scope=(body&&body.scope!=null)?body.scope:'all';
      if(act==='activation'){
        if(!ps.active)throw new Error('this pizza is archived: restore it first');
        if(scope==='all'){it3.sellable=!!body.active;
          if(body.active)S.menu.machines.forEach(function(mc){var mp=mpRow(mc.id,it3.product_id);if(!mp||!mp.archived_at)setMp(mc.id,it3.product_id,true,null);});}
        else{var mp2=mpRow(+scope,it3.product_id);if(mp2&&mp2.archived_at)throw new Error('archived at this machine: restore it first');setMp(+scope,it3.product_id,!!body.active,null);}
      } else if(act==='archive'){
        if(!ps.active)throw new Error('already archived');
        if(scope==='all'){ps.active=0;ps.archived_at=localNow();it3.active=false;
          var pr3=prod(it3.product_id);if(pr3)pr3.archived_at=localNow();}
        else setMp(+scope,it3.product_id,false,localNow());
      } else {
        if(scope==='all'){
          if(ps.active)S.menu.machines.forEach(function(mc){setMp(mc.id,it3.product_id,true,null);});
          else{ps.active=1;ps.archived_at=null;it3.active=true;it3.sellable=false;var pr4=prod(it3.product_id);if(pr4)pr4.archived_at=null;}
        } else {
          if(!ps.active)throw new Error('archived everywhere: restore for all machines first');
          setMp(+scope,it3.product_id,true,null);
        }
      }
      var full=adminMenu();
      return {ok:true,scope:scope,item:full.items.filter(function(x){return x.pizza_id===pzid3;})[0]||null,archived:full.archived};
    }
    if(r.indexOf('/catalog/products/')===0&&/\/catalog\/products\/\d+\/(archive|restore)$/.test(r)){
      var seg3=r.split('/'), cid=+seg3[3], cact=seg3[4], cp=prod(cid);
      if(!cp||cp.kind==='menu')throw new Error('product not found');
      if(cact==='archive'){
        var used=S.menu.items.filter(function(it){return it.active&&(it.recipe||[]).some(function(r){return r.product_id===cid;});});
        if(used.length)throw new Error('still used in the recipe of '+used.length+' pizza(s): archive or edit those first');
        cp.archived_at=localNow();
      } else { cp.archived_at=null; }
      return {ok:true,id:cid};
    }
    if(r==='/inventory/expiry') return expiryInfo(+(q.days||7));
    if(r==='/inventory/writeoff-expired'&&method==='POST'){
      var ex2=S.batches.filter(function(b){return b.qty>0&&b.expiry_date&&b.expiry_date<TODAY;}),tot=0;
      ex2.forEach(function(b){tot+=b.qty;var lid=b.location_id,pid=b.product_id,qq=b.qty;b.qty=0;syncRow(lid,pid);pushMovement({product_id:pid,from:lid,qty:qq,kind:'waste'});});
      return {ok:true,batches:ex2.length,written_off_qty:tot};
    }
    if(r==='/purchase-orders'&&method==='GET'){
      var all=S.pos.orders.map(poView).sort(function(a,b){return (b.open-a.open)||b.id-a.id;});
      return {today:TODAY,orders:all,open_count:all.filter(function(o){return o.open;}).length,overdue_count:all.filter(function(o){return o.overdue;}).length};
    }
    if(r==='/purchase-orders'&&method==='POST'){
      var sup=S.catalog.suppliers.filter(function(x){return x.id===body.supplier_id;})[0];
      if(!sup)throw new Error('supplier_id required');
      if(!body.items||!body.items.length)throw new Error('items required');
      if(!body.expected_at)throw new Error('expected_at required');
      var seq=S.pos.orders.length+1,id2=Math.max.apply(null,S.pos.orders.map(function(x){return x.id;}).concat([0]))+1;
      var dest=null;
      if(body.deliver_to==='machine'){
        if(!S.settings.po_direct_to_machine)throw new Error('direct delivery to a machine is switched off (settings: po_direct_to_machine)');
        dest=S.menu.machines.filter(function(x){return x.id===body.destination_machine_id;})[0];
        if(!dest)throw new Error('destination_machine_id required for machine delivery');
      }
      var items2=body.items.map(function(i,ix){var p=prod(i.product_id);if(!p||!(i.qty>0))throw new Error('each item needs product_id and qty > 0');
        var uc=i.unit_cost_cents==null?(p.unit_cost_cents||0):i.unit_cost_cents,dc0=i.discount_cents||0;
        if(dc0<0)throw new Error('discount_cents must be 0 or more');
        if(dc0>i.qty*uc)throw new Error('discount is more than the line value');
        return {id:newId++,purchase_order_id:id2,product_id:i.product_id,qty_ordered:i.qty,qty_received:0,unit_cost_cents:uc,discount_cents:dc0,line_total_cents:i.qty*uc-dc0,product_name:p.name_ar,sku:p.sku,unit:p.unit};});
      var po={id:id2,po_no:'PO-'+TODAY.slice(0,7).replace('-','')+'-'+String(seq).padStart(4,'0'),supplier_id:sup.id,status:'ordered',ordered_at:localNow(),expected_at:body.expected_at,received_at:null,
        total_cents:items2.reduce(function(a,i){return a+i.line_total_cents;},0),deliver_to:dest?'machine':'warehouse',destination_machine_id:dest?dest.id:null,destination_machine_name:dest?dest.name:null,receipts:[],note:body.note||'',supplier_name:sup.name,supplier_phone:sup.phone,items:items2};
      S.pos.orders.push(po);return poView(po);
    }
    if(r.indexOf('/purchase-orders/')===0){
      var seg=r.split('/'), po2=poFind(+seg[2]);
      if(!seg[3]&&method==='GET') return poView(po2);
      if(seg[3]==='cancel'&&method==='POST'){
        if(po2.status==='ordered')po2.status='cancelled';else if(po2.status==='partial')po2.status='closed';else throw new Error('this purchase order is '+po2.status);
        return poView(po2);
      }
      if(seg[3]==='receive'&&method==='POST'){
        if(po2.status!=='ordered'&&po2.status!=='partial')throw new Error('this purchase order is '+po2.status+', nothing left to receive');
        var lines=(body.lines&&body.lines.length)?body.lines:po2.items.filter(function(i){return i.qty_ordered>i.qty_received;}).map(function(i){return {item_id:i.id,qty:i.qty_ordered-i.qty_received};});
        var dcl=po2.deliver_to==='machine'?machineLoc(po2.destination_machine_id):dcLoc(),clean=[],taken={};
        lines.forEach(function(l){
          var it3=po2.items.filter(function(x){return x.id===l.item_id;})[0];
          if(!it3)throw new Error('item_id '+l.item_id+' is not on this purchase order');
          if(!(l.qty>0))return;
          taken[it3.id]=(taken[it3.id]||0)+l.qty;
          if(taken[it3.id]>it3.qty_ordered-it3.qty_received)throw new Error('qty is more than what is still open on this order ('+(it3.qty_ordered-it3.qty_received)+')');
          clean.push([it3,l]);});
        if(!clean.length)throw new Error('nothing to receive');
        clean.forEach(function(c){var it4=c[0],l=c[1];it4.qty_received+=l.qty;
          var bno=l.batch_no||(po2.po_no.slice(-4)+'-'+it4.product_id),bex=l.expiry_date||defaultExpiry(it4.product_id);
          putBatch(dcl.id,it4.product_id,l.qty,bno,bex);
          po2.receipts=po2.receipts||[];po2.receipts.push({id:newId++,purchase_order_id:po2.id,purchase_order_item_id:it4.id,product_id:it4.product_id,product_name:it4.product_name,location_id:dcl.id,location_name:dcl.name,batch_no:bno,qty:l.qty,expiry_date:bex,unit_cost_cents:it4.unit_cost_cents,line_total_cents:l.qty*it4.unit_cost_cents,received_at:new Date().toISOString()});
          pushMovement({product_id:it4.product_id,to:dcl.id,qty:l.qty,kind:'receive'});});
        var done=po2.items.every(function(i){return i.qty_received>=i.qty_ordered;});
        po2.status=done?'received':'partial';if(done)po2.received_at=localNow();
        return poView(po2);
      }
    }

    if(r==='/settings'&&method==='GET') return {settings:{po_direct_to_machine:S.settings.po_direct_to_machine?'1':'0'},po_direct_to_machine:!!S.settings.po_direct_to_machine,warehouses:S.settings.warehouses};
    if(r==='/settings'&&method==='PUT'){
      if(body.po_direct_to_machine===undefined)throw new Error('nothing to change');
      if(typeof body.po_direct_to_machine!=='boolean')throw new Error('po_direct_to_machine must be true or false');
      S.settings.po_direct_to_machine=body.po_direct_to_machine;return {ok:true,po_direct_to_machine:body.po_direct_to_machine};
    }
    if(r==='/customers'&&method==='GET'){
      var all2=S.customers.customers.map(custRow),qq=(q.q||'').toLowerCase();
      var f2=qq?all2.filter(function(c){return ((c.name||'')+' '+(c.phone||'')).toLowerCase().indexOf(qq)>=0;}):all2;
      return {customers:f2,tiers:S.customers.tiers,totals:S.customers.totals};
    }
    if(r.indexOf('/customers/')===0){
      var cid=+r.split('/')[2], cd=S.customerDetail[cid];
      if(!cd)throw new Error('customer not found');
      if(method==='PUT'){
        if(body.birth_date){if(!/^\d{4}-\d{2}-\d{2}$/.test(body.birth_date)||isNaN(Date.parse(body.birth_date)))throw new Error('birth_date must look like 1993-10-01');if(body.birth_date>TODAY)throw new Error('birth_date is in the future');}
        var base=S.customers.customers.filter(function(c){return c.id===cid;})[0];
        if(body.birth_date!==undefined){base.birth_date=body.birth_date||null;cd.customer.birth_date=base.birth_date;}
        return {ok:true,customer:custRow(base)};
      }
      var d2={};Object.keys(cd).forEach(function(k){d2[k]=cd[k];});d2.customer=custRow(cd.customer);return d2;
    }
    if(r==='/machines') return machines();
    if(r==='/movements') return S.movements.slice(0,+(q.limit||50));
    throw new Error('demo: unknown endpoint '+p);
  }
  window.__demoApi=function(path,opts){
    return new Promise(function(resolve,reject){
      setTimeout(function(){ try{ resolve(handle(path,opts)); }catch(e){ reject(e); } },140);
    });
  };
})();
