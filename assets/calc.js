/* Client-side mortgage calculators + URL share/pre-fill + optional scenario submission.
   Calculator math runs entirely in the browser. Nothing is sent anywhere unless the visitor
   explicitly submits the "Get Exact Numbers from George" form.
   Fields start with clearly labeled EXAMPLE values (not quoted or current rates). */
(function(root){
  'use strict';

  // ---- core math ----
  function monthlyRate(ratePct){ return ratePct/1200; }
  function pmt(principal, ratePct, years){
    var n=Math.round(years*12), r=monthlyRate(ratePct);
    if(!(principal>0)||!(n>0)) return 0;
    if(r===0) return principal/n;
    return principal*r/(1-Math.pow(1+r,-n));
  }
  function pv(payment, ratePct, years){
    var n=Math.round(years*12), r=monthlyRate(ratePct);
    if(!(payment>0)||!(n>0)) return 0;
    if(r===0) return payment*n;
    return payment*(1-Math.pow(1+r,-n))/r;
  }
  function balanceAfter(principal, ratePct, years, k){
    var n=Math.round(years*12), r=monthlyRate(ratePct);
    if(k>=n) return 0;
    if(r===0) return principal*(1-k/n);
    var p=pmt(principal,ratePct,years);
    return principal*Math.pow(1+r,k)-p*(Math.pow(1+r,k)-1)/r;
  }
  function round2(x){ return Math.round((x+Number.EPSILON)*100)/100; }

  // ---- existing 4 calculators (pure functions, unchanged contracts) ----
  function calcPayment(o){
    var loan=o.price-o.down; if(!(loan>0)) return {error:'Down payment must be less than the home price.'};
    var pi=pmt(loan,o.rate,o.years), tax=(o.taxYear||0)/12, ins=(o.insYear||0)/12, hoa=o.hoa||0, mi=o.mi||0;
    var total=pi+tax+ins+hoa+mi, n=Math.round(o.years*12);
    return {loan:loan, pi:pi, tax:tax, ins:ins, hoa:hoa, mi:mi, total:total,
            ltv:100*loan/o.price, totalInterest:pi*n-loan};
  }
  function calcAfford(o){
    var maxTotal=o.income*(o.dti/100)-o.debts;
    var other=(o.taxIns||0)+(o.hoa||0)+(o.mi||0);
    var maxPI=maxTotal-other;
    if(!(maxTotal>0)) return {error:'Your monthly debts already use the full budget at that debt-to-income percentage.'};
    if(!(maxPI>0)) return {error:'The taxes, insurance, HOA, and mortgage insurance you entered use up the budget.'};
    var loan=pv(maxPI,o.rate,o.years);
    return {maxTotal:maxTotal, maxPI:maxPI, other:other, loan:loan, price:loan+(o.down||0)};
  }
  function calcRefi(o){
    var newLoan=o.balance+(o.rollIn?o.closing:0);
    var newPI=pmt(newLoan,o.newRate,o.newYears);
    var savings=o.curPI-newPI;
    var curMonths=Math.round(o.remYears*12), newMonths=Math.round(o.newYears*12);
    var outOfPocket=o.rollIn?0:o.closing;
    var keepTotal=o.curPI*curMonths;
    var refiTotal=newPI*newMonths+outOfPocket;
    return {newLoan:newLoan,newPI:newPI,savings:savings,
            breakEvenMonths: savings>0 ? o.closing/savings : null,
            keepTotal:keepTotal, refiTotal:refiTotal, diff:keepTotal-refiTotal,
            curMonths:curMonths,newMonths:newMonths};
  }
  function calcRentBuy(o){
    var loan=o.price-o.down; if(!(loan>0)) return {error:'Down payment must be less than the home price.'};
    var N=Math.round(o.stayYears), n=Math.round(o.years*12);
    var g=(o.rentGrowth||0)/100, a=(o.appreciation||0)/100, sell=(o.sellPct||0)/100;
    var rent=0; for(var y=0;y<N;y++) rent+=12*o.rent*Math.pow(1+g,y);
    var pi=pmt(loan,o.rate,o.years), months=Math.min(N*12,n);
    var piPaid=pi*months;
    var carry=N*((o.taxYear||0)+(o.insYear||0)+12*(o.hoa||0)+((o.maintPct||0)/100)*o.price);
    var value=o.price*Math.pow(1+a,N);
    var proceeds=value*(1-sell)-balanceAfter(loan,o.rate,o.years,N*12);
    var ownNet=o.down+(o.closing||0)+piPaid+carry-proceeds;
    return {rent:rent, ownNet:ownNet, diff:rent-ownNet, pi:pi, value:value, proceeds:proceeds, N:N};
  }

  // ---- 5. DSCR / Investor Cash-Flow calculator ----
  function calcDSCR(o){
    if(!(o.price>0)) return {error:'Enter a purchase price greater than zero.'};
    var mode=(o.downMode==='amt')?'amt':'pct';
    var downAmt=(mode==='pct')?(o.price*(o.down/100)):o.down;
    if(downAmt<0) return {error:'Down payment cannot be negative.'};
    var loan=o.price-downAmt;
    if(!(loan>0)) return {error:'Down payment must be less than the purchase price.'};
    var pi=pmt(loan,o.rate,o.years);
    var tax=(o.taxYear||0)/12, ins=(o.insYear||0)/12, hoa=o.hoa||0, reserve=o.reserve||0;
    var pitia=pi+tax+ins+hoa;
    if(!(pitia>0)) return {error:'Monthly PITIA must be greater than zero.'};
    var rent=o.rent||0;
    var dscr=rent/pitia;
    var tier='low', tierLabel='Below 1.00';
    if(dscr>=1.25){ tier='strong'; tierLabel='Strong (1.25+)'; }
    else if(dscr>=1.0){ tier='standard'; tierLabel='Standard (1.00\u20131.24)'; }
    var netMonthly=rent-pitia-reserve;
    var annualCashFlow=netMonthly*12;
    var breakEvenRent=pitia+reserve;
    return {
      loan:loan, downAmt:downAmt, ltv:100*loan/o.price,
      pi:pi, tax:tax, ins:ins, hoa:hoa, reserve:reserve, pitia:pitia,
      dscr:dscr, tier:tier, tierLabel:tierLabel,
      netMonthly:netMonthly, annualCashFlow:annualCashFlow, breakEvenRent:breakEvenRent
    };
  }

  // ---- 6. Side-by-Side Loan Comparison (Conv vs FHA vs VA) ----
  // Illustrative annual PMI rate table by credit tier & LTV (estimates only, not a binding quote)
  function convPmiAnnualRate(ltv, creditTier){
    if(ltv<=80) return 0;
    var table={
      '760+':    [0.0019, 0.0030, 0.0046, 0.0058],
      '720-759': [0.0026, 0.0041, 0.0062, 0.0078],
      '680-719': [0.0038, 0.0059, 0.0085, 0.0108],
      '640-679': [0.0055, 0.0084, 0.0115, 0.0145],
      '620-639': [0.0070, 0.0105, 0.0140, 0.0175]
    };
    var row=table[creditTier]||table['720-759'];
    if(ltv<=85) return row[0];
    if(ltv<=90) return row[1];
    if(ltv<=95) return row[2];
    return row[3];
  }
  // Standard HUD annual MIP rate (for base loans <= $726,200; illustrative estimate)
  function fhaAnnualMipRate(ltv, years){
    if(years<=15) return ltv>90 ? 0.0040 : 0.0015;
    return ltv>95 ? 0.0055 : 0.0050;
  }
  // Standard VA purchase funding fee schedule
  function vaFundingFeeRate(downPct, vaUse){
    if(vaUse==='exempt') return 0;
    if(downPct>=10) return 0.0125;
    if(downPct>=5)  return 0.0150;
    return vaUse==='subsequent' ? 0.0330 : 0.0215;
  }
  function calcCompare(o){
    if(!(o.price>0)) return {error:'Enter a home price greater than zero.'};
    var years=o.years||30;
    var tax=(o.taxYear||0)/12, ins=(o.insYear||0)/12, hoa=o.hoa||0;
    var escHoa=tax+ins+hoa;

    function buildProgram(downPct, rate, upfrontPct, annualMiFn, miOnBase){
      if(downPct<0||downPct>=100) return {error:'Down payment % must be between 0 and 99.9.'};
      var downAmt=o.price*(downPct/100);
      var baseLoan=o.price-downAmt;
      var ltv=100*baseLoan/o.price;
      var upfrontFee=baseLoan*upfrontPct;
      var totalLoan=baseLoan+upfrontFee;
      var pi=pmt(totalLoan, rate, years);
      var annualMiRate=annualMiFn(ltv);
      var miMonthly=(miOnBase?baseLoan:totalLoan)*annualMiRate/12;
      var total=pi+miMonthly+escHoa;
      return {
        downPct:downPct, downAmt:downAmt, baseLoan:baseLoan, ltv:ltv,
        upfrontPct:upfrontPct*100, upfrontFee:upfrontFee, loan:totalLoan,
        rate:rate, pi:pi, annualMiPct:annualMiRate*100, mi:miMonthly,
        escHoa:escHoa, total:total, cashToClose:downAmt
      };
    }

    var convDown=(o.convDownPct!=null)?o.convDownPct:5;
    var fhaDown=(o.fhaDownPct!=null)?o.fhaDownPct:3.5;
    var vaDown=(o.vaDownPct!=null)?o.vaDownPct:0;
    var credit=o.creditTier||'720-759';
    var vaUse=o.vaUse||'first';

    var conv=buildProgram(convDown, o.convRate, 0, function(ltv){ return convPmiAnnualRate(ltv, credit); }, true);
    var fha=buildProgram(fhaDown, o.fhaRate, 0.0175, function(ltv){ return fhaAnnualMipRate(ltv, years); }, true);
    var va=buildProgram(vaDown, o.vaRate, vaFundingFeeRate(vaDown, vaUse), function(){ return 0; }, true);
    if(conv.error||fha.error||va.error) return {error:conv.error||fha.error||va.error};
    return {conv:conv, fha:fha, va:va, tax:tax, ins:ins, hoa:hoa, escHoa:escHoa};
  }

  // ---- HELOC / home equity (Dec 22, 2026, 7th calculator) ----
  // Draw period: interest-only payment on the balance drawn. Paying principal back lowers the
  // balance, so the required interest-only payment falls and the paid amount is available to draw again.
  function calcHeloc(o){
    var value=o.value, mortgage=o.mortgage, cltv=o.cltv, draw=o.draw, rate=o.rate;
    var drawYears=o.drawYears, repayYears=o.repayYears, paydown=o.paydown||0;
    if(!(value>0)) return {error:'Enter a home value greater than zero.'};
    if(mortgage<0||draw<0||paydown<0) return {error:'Balances and amounts cannot be negative.'};
    if(!(cltv>0)||cltv>100) return {error:'Max combined loan-to-value must be between 1% and 100%.'};
    if(rate<0) return {error:'The interest rate cannot be negative.'};
    if(!(drawYears>0)||!(repayYears>0)) return {error:'Draw and repayment periods must be greater than zero.'};
    var maxTotal=value*cltv/100;
    var maxLine=Math.max(0, maxTotal-mortgage);
    if(draw>maxLine+0.005) return {error:'The initial draw is more than the estimated maximum line.', maxLine:maxLine};
    var applied=Math.min(paydown, draw);
    var newBal=draw-applied;
    var mr=rate/1200;
    var ioBefore=draw*mr;
    var ioAfter=newBal*mr;
    var availBefore=maxLine-draw;
    var availAfter=maxLine-newBal;
    return {
      maxLine:maxLine, currentCltv:mortgage/value*100, draw:draw, applied:applied, newBal:newBal,
      ioBefore:ioBefore, ioAfter:ioAfter, reduction:ioBefore-ioAfter,
      availBefore:availBefore, availAfter:availAfter,
      repayBefore:pmt(draw, rate, repayYears), repayAfter:pmt(newBal, rate, repayYears),
      combinedLtvAfterDraw:(mortgage+draw)/value*100
    };
  }

  // ---- Sanitization & URL sharing helpers ----
  var PII_KEYS={name:1,email:1,phone:1,tel:1,ssn:1,dob:1,notes:1,address:1,borrower:1};
  var CALC_ALIASES={
    payment:'pay', pay:'pay',
    dscr:'dscr', investor:'dscr',
    compare:'cmp', cmp:'cmp', comparison:'cmp',
    afford:'aff', aff:'aff', affordability:'aff',
    refi:'refi', refinance:'refi',
    rentbuy:'rb', 'rent-buy':'rb', rb:'rb',
    heloc:'heloc', 'home-equity':'heloc', equity:'heloc',
    jumbo:'pay', 'jumbo-loan':'pay' // Dec 25, 2026: calc=jumbo opens Monthly payment with Jumbo defaults
  };
  var CANON_CALC_PARAM={pay:'payment', dscr:'dscr', cmp:'compare', aff:'afford', refi:'refi', rb:'rentbuy', heloc:'heloc'};

  // Comparison loan selection: 'conv' | 'fha' | 'va'. Returns canonical order, defaults to all 3.
  var CMP_LOANS=['conv','fha','va'];
  var CMP_DEFAULT=['conv','fha']; // Dec 19, 2026: VA unchecked by default (George)
  var CMP_LOAN_ALIASES={conv:'conv', conventional:'conv', fha:'fha', va:'va'};
  function parseLoans(v){
    if(v==null||String(v).trim()==='') return CMP_DEFAULT.slice();
    var want={};
    String(v).toLowerCase().split(/[,+|\s]+/).forEach(function(t){
      t=t.trim(); if(CMP_LOAN_ALIASES[t]) want[CMP_LOAN_ALIASES[t]]=1;
    });
    var out=CMP_LOANS.filter(function(k){ return want[k]; });
    return out.length ? out : CMP_DEFAULT.slice();
  }
  function loansParam(list){
    var sel=CMP_LOANS.filter(function(k){ return list&&list.indexOf(k)>=0; });
    return (sel.length===0||sel.join(',')===CMP_DEFAULT.join(',')) ? '' : sel.join(',');
  }

  function sanitizeText(str, maxLen){
    if(str==null) return '';
    var s=String(str)
      .replace(/<[^>]*>/g,'')
      .replace(/[<>]/g,'')
      .replace(/[\u0000-\u001F\u007F]/g,' ')
      .replace(/\s+/g,' ')
      .trim();
    var lim=maxLen||80;
    return s.length>lim ? s.slice(0,lim).trim() : s;
  }
  function slugify(str){
    return sanitizeText(str,60).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'');
  }
  function parseShareParams(searchStr){
    var raw=String(searchStr||'').replace(/^\?/,'');
    var out={calc:null, jumbo:false, fields:{}, agent:'', prop:'', utm_source:'', utm_medium:'', utm_campaign:''};
    if(!raw) return out;
    var sp=new URLSearchParams(raw);
    sp.forEach(function(v, k){
      var key=String(k||'').toLowerCase().trim();
      if(!key||PII_KEYS[key]) return;
      var clean=sanitizeText(v, 100);
      if(!clean) return;
      if(key==='calc'){
        out.calc=CALC_ALIASES[clean.toLowerCase()]||null;
        out.jumbo=/^jumbo(-loan)?$/.test(clean.toLowerCase());
      }else if(key==='agent'){
        out.agent=sanitizeText(v, 60);
      }else if(key==='prop'){
        out.prop=sanitizeText(v, 80);
      }else if(key==='utm_source'||key==='utm_medium'||key==='utm_campaign'){
        out[key]=sanitizeText(v, 80);
      }else{
        out.fields[key]=clean;
      }
    });
    return out;
  }
  function buildShareUrl(baseUrl, calcKey, values, tracking){
    var base=String(baseUrl||'https://georgeseeley.com/calculators.html').split('?')[0].split('#')[0];
    var sp=new URLSearchParams();
    var canon=CANON_CALC_PARAM[calcKey]||calcKey;
    if(canon) sp.set('calc', canon);
    if(values){
      Object.keys(values).forEach(function(k){
        var kl=k.toLowerCase();
        if(PII_KEYS[kl]) return;
        var v=values[k];
        if(v===undefined||v===null||String(v).trim()==='') return;
        sp.set(kl, String(v).replace(kl==='loans'?/[\$%\s]/g:/[\$%,\s]/g,''));
      });
    }
    if(tracking){
      ['agent','prop','utm_source','utm_medium','utm_campaign'].forEach(function(tk){
        if(tracking[tk]){
          var c=sanitizeText(tracking[tk], tk==='agent'?60:80);
          if(c) sp.set(tk, c);
        }
      });
    }
    var qs=sp.toString();
    return qs ? (base+'?'+qs) : base;
  }

  // ---- Property / offer label banner text (Dec 19, 2026) ----
  function bannerText(agent, prop, es){
    agent=sanitizeText(agent,60); prop=sanitizeText(prop,80);
    var who;
    if(prop){
      if(agent) who=es?('Escenario compartido por '+agent+' y George Seeley (NMLS #182933)'):('Scenario shared by '+agent+' & George Seeley (NMLS #182933)');
      else who=es?'Escenario de George Seeley (NMLS #182933)':'Scenario from George Seeley (NMLS #182933)';
      return prop+' \u2014 '+who;
    }
    if(agent) return es?('Escenario compartido por '+agent+' y George Seeley (NMLS #182933)'):('Shared with you by '+agent+' & George Seeley (NMLS #182933)');
    return '';
  }
  // ---- Pre-qual baseline snapshot helpers (pure) ----
  var PREFILL_SKIP={calc:1, agent:1, prop:1, utm_source:1, utm_medium:1, utm_campaign:1};
  function hasPrefillParams(parsed){
    if(!parsed) return false;
    var f=parsed.fields||{};
    return Object.keys(f).some(function(k){ return !PREFILL_SKIP[k] && String(f[k]).trim()!==''; });
  }
  function snapshotInputs(list){
    // list: array of {id, value, checked?, type?}
    var out={};
    (list||[]).forEach(function(it){
      if(!it||!it.id) return;
      out[it.id]=(it.type==='checkbox')?(it.checked?'1':'0'):String(it.value==null?'':it.value);
    });
    return out;
  }
  function sameSnapshot(a,b){
    if(!a||!b) return false;
    var ka=Object.keys(a), kb=Object.keys(b);
    if(ka.length!==kb.length) return false;
    for(var i=0;i<ka.length;i++){ if(!b.hasOwnProperty(ka[i])||a[ka[i]]!==b[ka[i]]) return false; }
    return true;
  }

  // ---- Jumbo defaults (Dec 25, 2026) ----
  // 2027 conforming 1-unit limit (Pima County / AZ floor, effective Jan 1, 2027): $855,400.
  // At 20% down, a price above $1,069,250 produces a loan above $855,400, so it needs jumbo financing.
  var JUMBO_CONFORMING_LIMIT_2027=855400;
  var JUMBO_PRICE_THRESHOLD_2027=1069250;
  var JUMBO_DOWN_PCT=20;
  function priceNumber(v){
    if(v==null) return NaN;
    var t=String(v).replace(/[\$%,\s]/g,'');
    return t===''?NaN:parseFloat(t);
  }
  function isJumboPrice(price){
    var p=priceNumber(price);
    return !isNaN(p) && p>JUMBO_PRICE_THRESHOLD_2027;
  }
  // Returns {jumbo, down, mi}: down = 20% of price (rounded to the dollar) unless the URL passed an
  // explicit down payment; mi = 0 unless the URL passed an explicit MI. Non-jumbo returns jumbo:false.
  function jumboDefaults(parsed){
    var f=(parsed&&parsed.fields)||{}, c=parsed?parsed.calc:null;
    var onPayment=(c==='pay'||!c);
    var jumbo=!!(parsed&&parsed.jumbo) || (onPayment && isJumboPrice(f.price));
    if(!jumbo) return {jumbo:false};
    var out={jumbo:true, down:null, mi:null};
    var p=priceNumber(f.price);
    if(!f.down && !isNaN(p) && p>0) out.down=Math.round(p*JUMBO_DOWN_PCT/100);
    if(!f.mi) out.mi=0;
    return out;
  }
  function fmtWhole(n){ return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

  var API={
    pmt:pmt, pv:pv, balanceAfter:balanceAfter, round2:round2,
    calcPayment:calcPayment, calcAfford:calcAfford, calcRefi:calcRefi, calcRentBuy:calcRentBuy,
    calcDSCR:calcDSCR, calcCompare:calcCompare, calcHeloc:calcHeloc,
    convPmiAnnualRate:convPmiAnnualRate, fhaAnnualMipRate:fhaAnnualMipRate, vaFundingFeeRate:vaFundingFeeRate,
    parseLoans:parseLoans, loansParam:loansParam, sanitizeText:sanitizeText, slugify:slugify, parseShareParams:parseShareParams, buildShareUrl:buildShareUrl,
    bannerText:bannerText, jumboDefaults:jumboDefaults, isJumboPrice:isJumboPrice,
    JUMBO_CONFORMING_LIMIT_2027:JUMBO_CONFORMING_LIMIT_2027, JUMBO_PRICE_THRESHOLD_2027:JUMBO_PRICE_THRESHOLD_2027, snapshotInputs:snapshotInputs, sameSnapshot:sameSnapshot, hasPrefillParams:hasPrefillParams
  };
  if(typeof module!=='undefined'&&module.exports){ module.exports=API; }
  root.PLCalc=API;

  // ---- UI wiring (browser only) ----
  if(typeof document==='undefined') return;

  // ---- Spanish localization (Dec 19, 2026, /es/calculadoras.html). English pages are unaffected. ----
  var ES_PAGE = (function(){
    try{
      var d=document.documentElement;
      return /^es\b/i.test(d.getAttribute('lang')||'') || (d.getAttribute('data-lang')||'').toLowerCase()==='es';
    }catch(e){ return false; }
  })();
  var PAGE_BASE = ES_PAGE ? 'https://georgeseeley.com/es/calculadoras.html' : 'https://georgeseeley.com/calculators.html';
  var ES_TEXT = {
    'Results update as you type.':'Los resultados se actualizan mientras escribe.',
    'Down payment must be less than the home price.':'El pago inicial debe ser menor que el precio de la casa.',
    'Your monthly debts already use the full budget at that debt-to-income percentage.':'Sus deudas mensuales ya usan todo el presupuesto con ese porcentaje de deuda a ingreso.',
    'The taxes, insurance, HOA, and mortgage insurance you entered use up the budget.':'Los impuestos, el seguro, la HOA y el seguro hipotecario que ingresó agotan el presupuesto.',
    'Enter a purchase price greater than zero.':'Ingrese un precio de compra mayor que cero.',
    'Down payment cannot be negative.':'El pago inicial no puede ser negativo.',
    'Down payment must be less than the purchase price.':'El pago inicial debe ser menor que el precio de compra.',
    'Monthly PITIA must be greater than zero.':'El PITIA mensual debe ser mayor que cero.',
    'Enter a home price greater than zero.':'Ingrese un precio de la casa mayor que cero.',
    'Down payment % must be between 0 and 99.9.':'El % de pago inicial debe estar entre 0 y 99.9.',
    'a home price':'un precio de la casa',
    'a down payment':'un pago inicial',
    'an interest rate':'una tasa de interés',
    'a purchase price':'un precio de compra',
    'monthly market rent':'la renta mensual de mercado',
    'your gross monthly income':'su ingreso mensual bruto',
    'your monthly debt payments (0 if none)':'sus pagos mensuales de deudas (0 si no tiene)',
    'a debt-to-income percentage':'un porcentaje de deuda a ingreso',
    'your current loan balance':'el saldo actual de su préstamo',
    'your current monthly principal & interest':'su capital e intereses mensuales actuales',
    'years remaining on your current loan':'los años restantes de su préstamo actual',
    'a new interest rate':'una nueva tasa de interés',
    'a new loan term':'un plazo del nuevo préstamo',
    'estimated closing costs (0 if none)':'los costos de cierre estimados (0 si no hay)',
    'your monthly rent':'su renta mensual',
    'how many years you would stay':'cuántos años se quedaría',
    'Conventional down %':'el % de pago inicial convencional',
    'Conventional rate':'la tasa convencional',
    'FHA down %':'el % de pago inicial FHA',
    'FHA rate':'la tasa FHA',
    'VA down %':'el % de pago inicial VA',
    'VA rate':'la tasa VA',
    'Conventional':'Convencional',
    'Enter numbers in a calculator above to attach a scenario summary.':'Ingrese números en una calculadora de arriba para adjuntar un resumen del escenario.',
    'No monthly savings at these numbers':'Sin ahorros mensuales con estos números',
    'Monthly Payment':'Pago mensual',
    'DSCR / Investor Cash Flow':'DSCR / Flujo de efectivo para inversionistas',
    'Loan Comparison (Conv vs FHA vs VA)':'Comparación de préstamos (Conv vs FHA vs VA)',
    'Affordability':'¿Cuánto puedo pagar?',
    'Refinance Break-Even':'Punto de equilibrio de refinanciamiento',
    'Rent vs Buy':'Rentar vs comprar',
    'Enter a home value greater than zero.':'Ingrese un valor de la vivienda mayor que cero.',
    'Balances and amounts cannot be negative.':'Los saldos y montos no pueden ser negativos.',
    'Max combined loan-to-value must be between 1% and 100%.':'El pr\u00e9stamo a valor combinado m\u00e1ximo debe estar entre 1% y 100%.',
    'The interest rate cannot be negative.':'La tasa de inter\u00e9s no puede ser negativa.',
    'Draw and repayment periods must be greater than zero.':'Los per\u00edodos de disposici\u00f3n y de pago deben ser mayores que cero.',
    'a home value':'un valor de la vivienda',
    'your current mortgage balance (0 if paid off)':'el saldo actual de su hipoteca (0 si ya est\u00e1 pagada)',
    'a maximum combined loan-to-value':'un pr\u00e9stamo a valor combinado m\u00e1ximo',
    'an initial draw amount':'un monto de disposici\u00f3n inicial',
    'a draw period':'un per\u00edodo de disposici\u00f3n',
    'a repayment period':'un per\u00edodo de pago',
    'HELOC / Home Equity':'HELOC / Capital de vivienda'
  };
  var ES_TIER = {strong:'Fuerte (1.25+)', standard:'Estándar (1.00\u20131.24)', low:'Por debajo de 1.0x'};
  function tr2(en,es){ return ES_PAGE?es:en; }
  function tr(s){ return (ES_PAGE && ES_TEXT.hasOwnProperty(s)) ? ES_TEXT[s] : s; }
  function tierText(r){ return ES_PAGE ? (ES_TIER[r.tier]||r.tierLabel) : r.tierLabel; }
  var usd=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0});
  var usd2=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:2});
  function $(id){return document.getElementById(id);}
  function val(id){var el=$(id); if(!el) return NaN; var v=String(el.value).replace(/[$,%\s,]/g,''); return v===''?NaN:parseFloat(v);}
  function opt(id){var v=val(id); return isNaN(v)?0:v;}
  function rawVal(id){var el=$(id); return el?String(el.value).trim():'';}
  function setVal(id, v){var el=$(id); if(!el||v==null) return; el.value=String(v);}

  var OK=tr('Results update as you type.');
  var tracking={agent:'', prop:'', utm_source:'', utm_medium:'', utm_campaign:''};
  var baseline=null; // pre-qual baseline snapshot (only when URL pre-filled calculator values)
  var baselineWanted=false;
  var activeCalc='pay';
  var summaries={pay:'', dscr:'', cmp:'', aff:'', refi:'', rb:'', heloc:''};
  var CALC_LABELS={
    pay:'Monthly Payment', dscr:'DSCR / Investor Cash Flow', cmp:'Loan Comparison (Conv vs FHA vs VA)',
    aff:'Affordability', refi:'Refinance Break-Even', rb:'Rent vs Buy', heloc:'HELOC / Home Equity'
  };
  var CALC_SECTION_ID={pay:'payment', dscr:'dscr', cmp:'compare', aff:'afford', refi:'refi', rb:'rent-buy', heloc:'heloc'};

  function setRes(id,vals,status,isErr){
    var el=$(id); if(!el) return;
    var bs=el.querySelectorAll('.res-row b'), h=el.querySelector('.hint');
    for(var i=0;i<bs.length;i++) bs[i].textContent=(vals&&vals[i]!=null)?vals[i]:'\u2014';
    if(h) h.textContent=status;
    el.classList.toggle('err',!!isErr);
  }
  function missing(fields){
    for(var i=0;i<fields.length;i++){ if(isNaN(val(fields[i][0]))) return ES_PAGE ? ('Ingrese '+tr(fields[i][1])+' para ver un estimado.') : ('Enter '+fields[i][1]+' to see an estimate.'); }
    return null;
  }

  function syncLeadSummary(){
    var sel=$('lead-calc'), pre=$('lead-summary-preview'), hid=$('lead-scenario-input');
    var key=(sel&&sel.value)?sel.value:activeCalc;
    var txt=summaries[key]||tr('Enter numbers in a calculator above to attach a scenario summary.');
    if(pre) pre.textContent=txt;
    if(hid) hid.value=tracking.prop ? ('Property/Offer: '+tracking.prop+'\n'+txt) : txt;
    if($('lead-active-calc')) $('lead-active-calc').value=CALC_LABELS[key]||key;
    if($('lead-agent')) $('lead-agent').value=tracking.agent||'';
    if($('lead-utm-source')) $('lead-utm-source').value=tracking.utm_source||'';
    if($('lead-utm-medium')) $('lead-utm-medium').value=tracking.utm_medium||'';
    if($('lead-utm-campaign')) $('lead-utm-campaign').value=tracking.utm_campaign||'';
    if($('lead-page-url')) $('lead-page-url').value=window.location.href;
  }

  function setActiveCalc(key){
    if(!CALC_SECTION_ID[key]) return;
    activeCalc=key;
    var sel=$('lead-calc'); if(sel) sel.value=key;
    document.querySelectorAll('.calc-nav a').forEach(function(a){
      a.classList.toggle('active', a.getAttribute('data-nav-calc')===key);
    });
    document.querySelectorAll('.calc').forEach(function(box){
      box.classList.toggle('is-active', box.id===CALC_SECTION_ID[key]);
    });
    syncLeadSummary();
  }

  function runPayment(){
    var m=missing([['pay-price','a home price'],['pay-down','a down payment'],['pay-rate','an interest rate']]);
    if(m){ summaries.pay=''; syncLeadSummary(); return setRes('res-pay',null,m); }
    var r=calcPayment({price:val('pay-price'),down:val('pay-down'),rate:val('pay-rate'),years:val('pay-term'),
      taxYear:opt('pay-tax'),insYear:opt('pay-ins'),hoa:opt('pay-hoa'),mi:opt('pay-mi')});
    if(r.error){ summaries.pay=''; syncLeadSummary(); return setRes('res-pay',null,tr(r.error),true); }
    setRes('res-pay',[usd2.format(r.total),usd2.format(r.pi),usd2.format(r.tax),usd2.format(r.ins),usd2.format(r.hoa),usd2.format(r.mi),
      usd.format(r.loan),r.ltv.toFixed(1)+'%',usd.format(r.totalInterest)],OK);
    summaries.pay='Monthly Payment | Price: '+usd.format(val('pay-price'))+' | Down: '+usd.format(val('pay-down'))+
      ' | Loan: '+usd.format(r.loan)+' ('+r.ltv.toFixed(1)+'% LTV) | Rate: '+val('pay-rate')+'% ('+val('pay-term')+'yr)'+
      ' | Est. Total: '+usd2.format(r.total)+'/mo (P&I '+usd2.format(r.pi)+', Tax '+usd2.format(r.tax)+', Ins '+usd2.format(r.ins)+', HOA '+usd2.format(r.hoa)+', MI '+usd2.format(r.mi)+')';
    syncLeadSummary();
  }

  function runDSCR(){
    var m=missing([['dscr-price','a purchase price'],['dscr-down','a down payment'],['dscr-rate','an interest rate'],['dscr-rent','monthly market rent']]);
    var badge=$('dscr-badge');
    if(m){
      if(badge){ badge.textContent=''; badge.className='dscr-badge'; }
      summaries.dscr=''; syncLeadSummary();
      return setRes('res-dscr',null,m);
    }
    var mode=$('dscr-down-mode')?$('dscr-down-mode').value:'pct';
    var r=calcDSCR({price:val('dscr-price'),down:val('dscr-down'),downMode:mode,rate:val('dscr-rate'),years:val('dscr-term'),
      rent:val('dscr-rent'),taxYear:opt('dscr-tax'),insYear:opt('dscr-ins'),hoa:opt('dscr-hoa'),reserve:opt('dscr-reserve')});
    if(r.error){
      if(badge){ badge.textContent=''; badge.className='dscr-badge'; }
      summaries.dscr=''; syncLeadSummary();
      return setRes('res-dscr',null,tr(r.error),true);
    }
    if(badge){
      badge.textContent=tierText(r);
      badge.className='dscr-badge '+r.tier;
    }
    var cfSign=r.netMonthly>=0?'+':'-';
    var acfSign=r.annualCashFlow>=0?'+':'-';
    var status=ES_PAGE
      ? ('DSCR = renta ('+usd2.format(val('dscr-rent'))+') / PITIA ('+usd2.format(r.pitia)+'). '+
        (r.reserve>0?('El flujo de efectivo neto también resta '+usd2.format(r.reserve)+'/mes de reserva.'):OK))
      : ('DSCR = Rent ('+usd2.format(val('dscr-rent'))+') / PITIA ('+usd2.format(r.pitia)+'). '+
        (r.reserve>0?('Net cash flow also deducts '+usd2.format(r.reserve)+'/mo reserve.'):OK));
    setRes('res-dscr',[
      r.dscr.toFixed(2)+'x',
      cfSign+usd2.format(Math.abs(r.netMonthly)),
      acfSign+usd.format(Math.abs(r.annualCashFlow)),
      usd2.format(r.pitia),
      usd2.format(r.pi),
      usd.format(r.loan),
      r.ltv.toFixed(1)+'%',
      usd2.format(r.breakEvenRent)
    ], status);
    summaries.dscr='DSCR Investor | Price: '+usd.format(val('dscr-price'))+' | Down: '+usd.format(r.downAmt)+
      ' | Loan: '+usd.format(r.loan)+' ('+r.ltv.toFixed(1)+'% LTV) | Rate: '+val('dscr-rate')+'% ('+val('dscr-term')+'yr)'+
      ' | Rent: '+usd2.format(val('dscr-rent'))+'/mo | PITIA: '+usd2.format(r.pitia)+'/mo | DSCR: '+r.dscr.toFixed(2)+'x ('+tierText(r)+')'+
      ' | Net Cash Flow: '+cfSign+usd2.format(Math.abs(r.netMonthly))+'/mo';
    syncLeadSummary();
  }

  var CMP_NAMES={conv:'Conventional', fha:'FHA', va:'VA'};
  function selectedLoans(){
    if(!$('cmp-show-conv')) return CMP_DEFAULT.slice();
    var sel=CMP_LOANS.filter(function(k){ var c=$('cmp-show-'+k); return c&&c.checked; });
    return sel.length ? sel : CMP_DEFAULT.slice();
  }
  function applyLoanVisibility(){
    var sel=selectedLoans();
    CMP_LOANS.forEach(function(k){
      var on=sel.indexOf(k)>=0;
      document.querySelectorAll('#compare [data-loan="'+k+'"], #compare [data-loan-group="'+k+'"]').forEach(function(el){ el.hidden=!on; });
    });
    document.querySelectorAll('#compare .cmp-prog').forEach(function(el){ /* keep values; hidden groups keep their inputs */ });
  }
  function runCompare(){
    var sel=selectedLoans();
    applyLoanVisibility();
    var need=[['cmp-price','a home price']];
    sel.forEach(function(k){ need.push(['cmp-'+k+'-down', CMP_NAMES[k]+' down %']); need.push(['cmp-'+k+'-rate', CMP_NAMES[k]+' rate']); });
    var m=missing(need);
    var el=$('res-cmp'), h=el?el.querySelector('.hint'):null;
    function clearTable(msg,isErr){
      if(!el) return;
      el.querySelectorAll('[data-cell]').forEach(function(c){ c.textContent='\u2014'; });
      el.querySelectorAll('.cmp-tile').forEach(function(t){ t.classList.remove('lowest'); });
      if(h) h.textContent=msg;
      el.classList.toggle('err',!!isErr);
      summaries.cmp=''; syncLeadSummary();
    }
    if(m) return clearTable(m,false);
    var r=calcCompare({
      price:val('cmp-price'), years:val('cmp-term'),
      taxYear:opt('cmp-tax'), insYear:opt('cmp-ins'), hoa:opt('cmp-hoa'),
      creditTier:$('cmp-credit')?$('cmp-credit').value:'720-759',
      vaUse:$('cmp-va-use')?$('cmp-va-use').value:'first',
      convDownPct:val('cmp-conv-down'), convRate:val('cmp-conv-rate'),
      fhaDownPct:val('cmp-fha-down'), fhaRate:val('cmp-fha-rate'),
      vaDownPct:val('cmp-va-down'), vaRate:val('cmp-va-rate')
    });
    if(r.error) return clearTable(tr(r.error),true);
    function fillCol(p, obj){
      var map={
        down: obj.downPct.toFixed(1)+'% ('+usd.format(obj.downAmt)+')',
        upfront: obj.upfrontFee>0 ? (usd.format(obj.upfrontFee)+' ('+obj.upfrontPct.toFixed(2)+'%)') : '$0',
        loan: usd.format(obj.loan),
        pi: usd2.format(obj.pi),
        mi: obj.mi>0 ? (usd2.format(obj.mi)+' ('+obj.annualMiPct.toFixed(2)+'%)') : '$0.00',
        esc: usd2.format(obj.escHoa),
        total: usd2.format(obj.total),
        cash: usd.format(obj.cashToClose)
      };
      Object.keys(map).forEach(function(k){
        el.querySelectorAll('[data-cell="'+p+'-'+k+'"]').forEach(function(cell){ cell.textContent=map[k]; });
      });
    }
    fillCol('conv', r.conv); fillCol('fha', r.fha); fillCol('va', r.va);
    // highlight lowest monthly payment among the checked loans (only when 2+ are shown)
    var min=Math.min.apply(null, sel.map(function(k){ return r[k].total; }));
    el.querySelectorAll('.cmp-tile').forEach(function(t){
      var k=t.getAttribute('data-loan');
      t.classList.toggle('lowest', sel.length>1 && sel.indexOf(k)>=0 && Math.abs(r[k].total-min)<0.005);
    });
    el.classList.remove('err');
    if(h) h.textContent=ES_PAGE
      ? ((sel.length>1?'Estimado lado a lado':'Estimado')+' con sus tasas de ejemplo. FHA incluye el 1.75% de UFMIP financiado; VA incluye la comisión de financiamiento financiada, salvo que esté exento.')
      : ((sel.length>1?'Side-by-side estimate':'Estimate')+' using your example rates. FHA includes 1.75% financed UFMIP; VA includes financed funding fee unless exempt.');
    summaries.cmp='Loan Comparison | Price: '+usd.format(val('cmp-price'))+' ('+val('cmp-term')+'yr, credit '+($('cmp-credit')?$('cmp-credit').value:'')+')'+
      sel.map(function(k){ return ' | '+CMP_NAMES[k].replace('Conventional','Conv')+' ('+r[k].downPct+'% @ '+r[k].rate+'%): '+usd2.format(r[k].total)+'/mo'; }).join('');
    syncLeadSummary();
  }

  function runAfford(){
    var m=missing([['aff-income','your gross monthly income'],['aff-debts','your monthly debt payments (0 if none)'],['aff-dti','a debt-to-income percentage'],['aff-rate','an interest rate']]);
    if(m){ summaries.aff=''; syncLeadSummary(); return setRes('res-aff',null,m); }
    var r=calcAfford({income:val('aff-income'),debts:val('aff-debts'),dti:val('aff-dti'),rate:val('aff-rate'),years:val('aff-term'),
      down:opt('aff-down'),taxIns:opt('aff-taxins'),hoa:opt('aff-hoa'),mi:opt('aff-mi')});
    if(r.error){ summaries.aff=''; syncLeadSummary(); return setRes('res-aff',null,tr(r.error),true); }
    setRes('res-aff',[usd.format(r.price),usd2.format(r.maxTotal),usd2.format(r.maxPI),usd.format(r.loan)],OK);
    summaries.aff='Affordability | Gross Income: '+usd.format(val('aff-income'))+'/mo | Debts: '+usd.format(val('aff-debts'))+'/mo | DTI: '+val('aff-dti')+'%'+
      ' | Rate: '+val('aff-rate')+'% ('+val('aff-term')+'yr) | Down: '+usd.format(opt('aff-down'))+' | Est. Price Ceiling: '+usd.format(r.price)+' (Max Housing: '+usd2.format(r.maxTotal)+'/mo)';
    syncLeadSummary();
  }

  function runRefi(){
    var m=missing([['refi-balance','your current loan balance'],['refi-curpi','your current monthly principal & interest'],['refi-rem','years remaining on your current loan'],['refi-rate','a new interest rate'],['refi-term','a new loan term'],['refi-closing','estimated closing costs (0 if none)']]);
    if(m){ summaries.refi=''; syncLeadSummary(); return setRes('res-refi',null,m); }
    var r=calcRefi({balance:val('refi-balance'),curPI:val('refi-curpi'),remYears:val('refi-rem'),newRate:val('refi-rate'),newYears:val('refi-term'),
      closing:val('refi-closing'),rollIn:$('refi-roll').checked});
    var be=r.breakEvenMonths===null?tr('No monthly savings at these numbers'):(ES_PAGE?(r.breakEvenMonths.toFixed(0)+' meses ('+(r.breakEvenMonths/12).toFixed(1)+' años)'):(r.breakEvenMonths.toFixed(0)+' months ('+(r.breakEvenMonths/12).toFixed(1)+' years)'));
    var cmp=ES_PAGE
      ? (r.diff>=0?('Los pagos totales son aproximadamente '+usd.format(r.diff)+' menores con el refinanciamiento'):('Los pagos totales son aproximadamente '+usd.format(-r.diff)+' mayores con el refinanciamiento'))
      : (r.diff>=0?('Total payments are about '+usd.format(r.diff)+' lower with the refinance'):('Total payments are about '+usd.format(-r.diff)+' higher with the refinance'));
    setRes('res-refi',[usd2.format(r.newPI),(r.savings>=0?'-':'+')+usd2.format(Math.abs(r.savings)),be,usd.format(r.newLoan),usd.format(r.keepTotal),usd.format(r.refiTotal)],cmp+(ES_PAGE?' durante los plazos completos ingresados.':' over the full terms entered.'));
    summaries.refi='Refinance Break-Even | Balance: '+usd.format(val('refi-balance'))+' | Current P&I: '+usd2.format(val('refi-curpi'))+
      ' | New Rate: '+val('refi-rate')+'% ('+val('refi-term')+'yr) | New P&I: '+usd2.format(r.newPI)+' | Monthly Change: '+(r.savings>=0?'-':'+')+usd2.format(Math.abs(r.savings))+' | Break-even: '+be;
    syncLeadSummary();
  }

  function runRentBuy(){
    var m=missing([['rb-rent','your monthly rent'],['rb-price','a home price'],['rb-down','a down payment'],['rb-rate','an interest rate'],['rb-years','how many years you would stay']]);
    if(m){ summaries.rb=''; syncLeadSummary(); return setRes('res-rb',null,m); }
    var r=calcRentBuy({rent:val('rb-rent'),rentGrowth:opt('rb-rentg'),price:val('rb-price'),down:val('rb-down'),rate:val('rb-rate'),years:val('rb-term'),
      taxYear:opt('rb-tax'),insYear:opt('rb-ins'),hoa:opt('rb-hoa'),maintPct:opt('rb-maint'),appreciation:opt('rb-appr'),sellPct:opt('rb-sell'),
      closing:opt('rb-closing'),stayYears:val('rb-years')});
    if(r.error){ summaries.rb=''; syncLeadSummary(); return setRes('res-rb',null,tr(r.error),true); }
    var msg=ES_PAGE
      ? (r.diff>=0?('En '+r.N+' años, ser propietario resulta aproximadamente '+usd.format(r.diff)+' menos costoso en costo neto que rentar, según sus supuestos.'):('En '+r.N+' años, rentar resulta aproximadamente '+usd.format(-r.diff)+' menos costoso que ser propietario, según sus supuestos.'))
      : (r.diff>=0?('Over '+r.N+' years, owning comes out about '+usd.format(r.diff)+' lower in net cost than renting, using your assumptions.'):('Over '+r.N+' years, renting comes out about '+usd.format(-r.diff)+' lower in cost than owning, using your assumptions.'));
    setRes('res-rb',[usd.format(r.rent),usd.format(r.ownNet),usd2.format(r.pi),usd.format(r.value),usd.format(r.proceeds)],msg);
    summaries.rb='Rent vs Buy ('+r.N+' yrs) | Rent: '+usd.format(val('rb-rent'))+'/mo | Price: '+usd.format(val('rb-price'))+' | Down: '+usd.format(val('rb-down'))+
      ' | Rate: '+val('rb-rate')+'% | Total Rent: '+usd.format(r.rent)+' vs Net Own Cost: '+usd.format(r.ownNet);
    syncLeadSummary();
  }

  function runHeloc(){
    if(!$('heloc-value')) return;
    var box=$('heloc-paydown-box');
    function clearBox(){ if(box){ box.hidden=true; } }
    var m=missing([['heloc-value','a home value'],['heloc-mortgage','your current mortgage balance (0 if paid off)'],['heloc-cltv','a maximum combined loan-to-value'],['heloc-draw','an initial draw amount'],['heloc-rate','an interest rate'],['heloc-drawyears','a draw period'],['heloc-repayyears','a repayment period']]);
    if(m){ clearBox(); summaries.heloc=''; syncLeadSummary(); return setRes('res-heloc',null,m); }
    var r=calcHeloc({value:val('heloc-value'),mortgage:val('heloc-mortgage'),cltv:val('heloc-cltv'),draw:val('heloc-draw'),rate:val('heloc-rate'),
      drawYears:val('heloc-drawyears'),repayYears:val('heloc-repayyears'),paydown:opt('heloc-paydown')});
    if(r.error){
      clearBox(); summaries.heloc=''; syncLeadSummary();
      var err=r.error;
      if(err.indexOf('The initial draw is more')===0){
        var ml=r.maxLine||0;
        err=ES_PAGE
          ? ('La disposici\u00f3n inicial es mayor que la l\u00ednea m\u00e1xima estimada ('+usd.format(ml)+'). Reduzca la disposici\u00f3n, o revise el valor de la vivienda, el saldo de la hipoteca o el pr\u00e9stamo a valor combinado.')
          : ('The initial draw is more than the estimated maximum line ('+usd.format(ml)+'). Lower the draw, or review the home value, mortgage balance, or combined loan-to-value.');
      } else err=tr(err);
      return setRes('res-heloc',null,err,true);
    }
    var drawYrs=val('heloc-drawyears'), repayYrs=val('heloc-repayyears');
    setRes('res-heloc',[
      usd.format(r.maxLine),
      usd2.format(r.ioBefore),
      usd2.format(r.ioAfter),
      '-'+usd2.format(r.reduction)+(ES_PAGE?'/mes':'/mo'),
      usd.format(r.availAfter)+' (+'+usd.format(r.applied)+')',
      usd2.format(r.repayAfter)
    ], '');
    var h=$('res-heloc')?$('res-heloc').querySelector('.hint'):null;
    var status;
    if(r.maxLine<=0){
      status=ES_PAGE?'Con estos n\u00fameros, el saldo de la hipoteca ya alcanza o supera el pr\u00e9stamo a valor combinado m\u00e1ximo, por lo que no se estima una l\u00ednea disponible.'
                    :'At these numbers, the mortgage balance already meets or exceeds the maximum combined loan-to-value, so no available line is estimated.';
    } else if(r.applied>0){
      status=ES_PAGE
        ? ('Si paga '+usd.format(r.applied)+' del saldo durante el per\u00edodo de disposici\u00f3n, su pago estimado de solo intereses baja de '+usd2.format(r.ioBefore)+' a '+usd2.format(r.ioAfter)+' al mes, y esos '+usd.format(r.applied)+' vuelven a estar disponibles para usar.')
        : ('If you pay down '+usd.format(r.applied)+' of the balance during the draw period, your estimated interest-only payment drops from '+usd2.format(r.ioBefore)+' to '+usd2.format(r.ioAfter)+' a month, and that '+usd.format(r.applied)+' becomes available to draw again.');
    } else {
      status=ES_PAGE?'Mueva el control o ingrese un monto en "Si usted paga" para ver c\u00f3mo baja su pago al reducir el saldo.'
                    :'Move the slider or enter an amount under "If you pay down" to see how your payment drops when you reduce the balance.';
    }
    if(h) h.textContent=status;
    if(box){
      box.hidden=false;
      var set=function(id,t){ var e=$(id); if(e) e.textContent=t; };
      set('heloc-pb-before', usd2.format(r.ioBefore));
      set('heloc-pb-after', usd2.format(r.ioAfter));
      set('heloc-pb-paid', usd.format(r.applied));
      set('heloc-pb-drop', r.reduction>0 ? ('\u2193 '+usd2.format(r.reduction)+(ES_PAGE?'/mes menos':' less per month')) : (ES_PAGE?'Sin cambio todav\u00eda':'No change yet'));
      set('heloc-pb-restored', usd.format(r.applied));
      var bb=$('heloc-bar-before'), ba=$('heloc-bar-after');
      var wBefore=r.ioBefore>0?100:0, wAfter=r.ioBefore>0?Math.max(0,Math.min(100,r.ioAfter/r.ioBefore*100)):0;
      if(bb) bb.style.width=wBefore+'%';
      if(ba) ba.style.width=wAfter+'%';
    }
    var sl=$('heloc-paydown-slider');
    if(sl){ sl.max=String(Math.max(0, Math.round(r.draw))); sl.value=String(Math.round(r.applied)); }
    summaries.heloc='HELOC / Home Equity | Home value: '+usd.format(val('heloc-value'))+' | Mortgage balance: '+usd.format(val('heloc-mortgage'))+
      ' | Max CLTV: '+val('heloc-cltv')+'% | Est. max line: '+usd.format(r.maxLine)+' | Initial draw: '+usd.format(r.draw)+
      ' | Example rate: '+val('heloc-rate')+'% | Draw '+drawYrs+' yr / Repay '+repayYrs+' yr'+
      ' | Interest-only payment: '+usd2.format(r.ioBefore)+'/mo | Paydown: '+usd.format(r.applied)+' -> new payment: '+usd2.format(r.ioAfter)+'/mo'+
      ' | Repayment-period P&I (after paydown): '+usd2.format(r.repayAfter)+'/mo';
    syncLeadSummary();
  }

  // ---- Share link serialization per calculator ----
  function getCalcValues(key){
    if(key==='pay') return {price:rawVal('pay-price'),down:rawVal('pay-down'),rate:rawVal('pay-rate'),term:rawVal('pay-term'),tax:rawVal('pay-tax'),ins:rawVal('pay-ins'),hoa:rawVal('pay-hoa'),mi:rawVal('pay-mi')};
    if(key==='dscr') return {price:rawVal('dscr-price'),down:rawVal('dscr-down'),downmode:rawVal('dscr-down-mode'),rate:rawVal('dscr-rate'),term:rawVal('dscr-term'),rent:rawVal('dscr-rent'),tax:rawVal('dscr-tax'),ins:rawVal('dscr-ins'),hoa:rawVal('dscr-hoa'),reserve:rawVal('dscr-reserve')};
    if(key==='cmp'){ var cv={price:rawVal('cmp-price'),term:rawVal('cmp-term'),tax:rawVal('cmp-tax'),ins:rawVal('cmp-ins'),hoa:rawVal('cmp-hoa'),credit:rawVal('cmp-credit'),vause:rawVal('cmp-va-use'),convdown:rawVal('cmp-conv-down'),convrate:rawVal('cmp-conv-rate'),fhadown:rawVal('cmp-fha-down'),fharate:rawVal('cmp-fha-rate'),vadown:rawVal('cmp-va-down'),varate:rawVal('cmp-va-rate')}; var lp=loansParam(selectedLoans()); if(lp) cv.loans=lp; return cv; }
    if(key==='aff') return {income:rawVal('aff-income'),debts:rawVal('aff-debts'),dti:rawVal('aff-dti'),rate:rawVal('aff-rate'),term:rawVal('aff-term'),down:rawVal('aff-down'),taxins:rawVal('aff-taxins'),hoa:rawVal('aff-hoa'),mi:rawVal('aff-mi')};
    if(key==='refi') return {balance:rawVal('refi-balance'),curpi:rawVal('refi-curpi'),rem:rawVal('refi-rem'),rate:rawVal('refi-rate'),term:rawVal('refi-term'),closing:rawVal('refi-closing'),roll:$('refi-roll')&&$('refi-roll').checked?'1':'0'};
    if(key==='rb') return {rent:rawVal('rb-rent'),rentg:rawVal('rb-rentg'),price:rawVal('rb-price'),down:rawVal('rb-down'),rate:rawVal('rb-rate'),term:rawVal('rb-term'),years:rawVal('rb-years'),closing:rawVal('rb-closing'),tax:rawVal('rb-tax'),ins:rawVal('rb-ins'),hoa:rawVal('rb-hoa'),maint:rawVal('rb-maint'),appr:rawVal('rb-appr'),sell:rawVal('rb-sell')};
    if(key==='heloc') return {value:rawVal('heloc-value'),mortgage:rawVal('heloc-mortgage'),cltv:rawVal('heloc-cltv'),draw:rawVal('heloc-draw'),rate:rawVal('heloc-rate'),drawyears:rawVal('heloc-drawyears'),repayyears:rawVal('heloc-repayyears'),paydown:rawVal('heloc-paydown')};
    return {};
  }

  var CHECK_SVG='<svg class="copy-ico" viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="11" fill="#fff"/><path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke="#2c7a1f" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var toastEl=null, toastTimer=null;
  function showToast(msg){
    if(!toastEl){
      toastEl=document.createElement('div');
      toastEl.className='copy-toast';
      toastEl.setAttribute('role','status');
      toastEl.setAttribute('aria-live','polite');
      document.body.appendChild(toastEl);
    }
    toastEl.textContent='';
    var tick=document.createElement('span'); tick.className='tick'; tick.textContent='\u2713';
    toastEl.appendChild(tick);
    toastEl.appendChild(document.createTextNode(msg));
    // restart transition if a previous toast is still visible
    toastEl.classList.remove('show');
    void toastEl.offsetWidth;
    toastEl.classList.add('show');
    if(toastTimer) clearTimeout(toastTimer);
    toastTimer=setTimeout(function(){ toastEl.classList.remove('show'); }, 2500);
  }
  function copyText(text, btn, doneLabel, toastMsg){
    if(btn&&!btn.getAttribute('data-orig-html')) btn.setAttribute('data-orig-html', btn.innerHTML);
    function ok(){
      if(navigator&&typeof navigator.vibrate==='function'){ try{ navigator.vibrate(30); }catch(_){} }
      if(btn){
        btn.innerHTML=CHECK_SVG+'<span>'+(doneLabel||'Link copied!')+'</span>';
        btn.classList.add('copied');
        if(btn._copyTimer) clearTimeout(btn._copyTimer);
        btn._copyTimer=setTimeout(function(){ btn.innerHTML=btn.getAttribute('data-orig-html'); btn.classList.remove('copied'); }, 2500);
      }
      showToast(toastMsg||'Link copied to clipboard');
    }
    if(navigator.clipboard&&navigator.clipboard.writeText){
      navigator.clipboard.writeText(text).then(ok, function(){ fallbackCopy(text, ok); });
    }else{
      fallbackCopy(text, ok);
    }
  }
  function fallbackCopy(text, cb){
    var ta=document.createElement('textarea');
    ta.value=text; ta.setAttribute('readonly',''); ta.style.position='fixed'; ta.style.opacity='0';
    document.body.appendChild(ta); ta.select();
    try{ document.execCommand('copy'); }catch(e){}
    document.body.removeChild(ta);
    if(cb) cb();
  }

  // ---- Apply URL parameters on load ----
  function applyUrlParams(){
    var p=parseShareParams(window.location.search);
    tracking.agent=p.agent;
    tracking.prop=p.prop||'';
    tracking.utm_source=p.utm_source;
    tracking.utm_medium=p.utm_medium;
    tracking.utm_campaign=p.utm_campaign;

    if(p.agent||p.prop){
      var banner=$('agent-banner'), btxt=$('agent-banner-text');
      if(banner&&btxt){
        btxt.textContent=bannerText(p.agent, p.prop, ES_PAGE);
        banner.hidden=false;
      }
    }
    baselineWanted=hasPrefillParams(p);

    var f=p.fields, c=p.calc;
    // Apply shared property fields to relevant calculators
    if(c==='pay'||!c){
      if(f.price) setVal('pay-price', f.price);
      if(f.down){
        var dn=parseFloat(f.down), pr=val('pay-price');
        // If someone shares ?calc=payment&price=450000&down=20 (a percentage <=100), convert to dollars for payment calc
        setVal('pay-down', (!isNaN(dn)&&dn>0&&dn<=100&&!isNaN(pr)&&f.downmode!=='amt') ? Math.round(pr*dn/100) : f.down);
      }
      if(f.rate) setVal('pay-rate', f.rate);
      if(f.term) setVal('pay-term', f.term);
      if(f.tax) setVal('pay-tax', f.tax);
      if(f.ins) setVal('pay-ins', f.ins);
      if(f.hoa) setVal('pay-hoa', f.hoa);
      if(f.mi) setVal('pay-mi', f.mi);
    }
    if(c==='dscr'||!c){
      if(f.price) setVal('dscr-price', f.price);
      if(f.downmode) setVal('dscr-down-mode', f.downmode==='amt'?'amt':'pct');
      else if(f.down){
        var ddn=parseFloat(f.down);
        if(!isNaN(ddn)&&ddn>100) setVal('dscr-down-mode','amt');
        else if(!isNaN(ddn)) setVal('dscr-down-mode','pct');
      }
      if(f.down) setVal('dscr-down', f.down);
      if(f.rate) setVal('dscr-rate', f.rate);
      if(f.term) setVal('dscr-term', f.term);
      if(f.rent) setVal('dscr-rent', f.rent);
      if(f.tax) setVal('dscr-tax', f.tax);
      if(f.ins) setVal('dscr-ins', f.ins);
      if(f.hoa) setVal('dscr-hoa', f.hoa);
      if(f.reserve) setVal('dscr-reserve', f.reserve);
    }
    if(c==='cmp'||!c){
      if(f.price) setVal('cmp-price', f.price);
      if(f.term) setVal('cmp-term', f.term);
      if(f.tax) setVal('cmp-tax', f.tax);
      if(f.ins) setVal('cmp-ins', f.ins);
      if(f.hoa) setVal('cmp-hoa', f.hoa);
      if(f.credit) setVal('cmp-credit', f.credit);
      if(f.vause) setVal('cmp-va-use', f.vause);
      if(f.convdown) setVal('cmp-conv-down', f.convdown);
      if(f.convrate) setVal('cmp-conv-rate', f.convrate);
      if(f.fhadown) setVal('cmp-fha-down', f.fhadown);
      if(f.fharate) setVal('cmp-fha-rate', f.fharate);
      if(f.vadown) setVal('cmp-va-down', f.vadown);
      if(f.varate) setVal('cmp-va-rate', f.varate);
    }
    if(c==='aff'){
      if(f.income) setVal('aff-income', f.income);
      if(f.debts) setVal('aff-debts', f.debts);
      if(f.dti) setVal('aff-dti', f.dti);
      if(f.rate) setVal('aff-rate', f.rate);
      if(f.term) setVal('aff-term', f.term);
      if(f.down) setVal('aff-down', f.down);
      if(f.taxins) setVal('aff-taxins', f.taxins);
      if(f.hoa) setVal('aff-hoa', f.hoa);
      if(f.mi) setVal('aff-mi', f.mi);
    }
    if(c==='refi'){
      if(f.balance) setVal('refi-balance', f.balance);
      if(f.curpi) setVal('refi-curpi', f.curpi);
      if(f.rem) setVal('refi-rem', f.rem);
      if(f.rate) setVal('refi-rate', f.rate);
      if(f.term) setVal('refi-term', f.term);
      if(f.closing) setVal('refi-closing', f.closing);
      if(f.roll&&$('refi-roll')) $('refi-roll').checked=(f.roll==='1'||f.roll==='true');
    }
    if(c==='rb'){
      if(f.rent) setVal('rb-rent', f.rent);
      if(f.rentg) setVal('rb-rentg', f.rentg);
      if(f.price) setVal('rb-price', f.price);
      if(f.down) setVal('rb-down', f.down);
      if(f.rate) setVal('rb-rate', f.rate);
      if(f.term) setVal('rb-term', f.term);
      if(f.years) setVal('rb-years', f.years);
      if(f.closing) setVal('rb-closing', f.closing);
      if(f.tax) setVal('rb-tax', f.tax);
      if(f.ins) setVal('rb-ins', f.ins);
      if(f.hoa) setVal('rb-hoa', f.hoa);
      if(f.maint) setVal('rb-maint', f.maint);
      if(f.appr) setVal('rb-appr', f.appr);
      if(f.sell) setVal('rb-sell', f.sell);
    }

    // Jumbo defaults (Dec 25, 2026): calc=jumbo, or calc=payment with a price above $1,069,250
    applyJumboDefaults(p);

    if(c==='heloc'){
      if(f.value) setVal('heloc-value', f.value);
      if(f.mortgage) setVal('heloc-mortgage', f.mortgage);
      if(f.cltv) setVal('heloc-cltv', f.cltv);
      if(f.draw) setVal('heloc-draw', f.draw);
      if(f.rate) setVal('heloc-rate', f.rate);
      if(f.drawyears) setVal('heloc-drawyears', f.drawyears);
      if(f.repayyears) setVal('heloc-repayyears', f.repayyears);
      if(f.paydown) setVal('heloc-paydown', f.paydown);
    }

    if($('cmp-show-conv')){
      var loans=parseLoans((c==='cmp'||!c)?f.loans:'');
      CMP_LOANS.forEach(function(k){ $('cmp-show-'+k).checked=loans.indexOf(k)>=0; });
    }

    if(c&&CALC_SECTION_ID[c]){
      setActiveCalc(c);
      var target=$(CALC_SECTION_ID[c]);
      if(target) setTimeout(function(){ target.scrollIntoView({behavior:'smooth', block:'start'}); }, 60);
    }else{
      setActiveCalc('pay');
    }
  }

  function applyJumboDefaults(p){
    var j=jumboDefaults(p);
    var note=$('jumbo-note');
    if(!j.jumbo){ if(note) note.hidden=true; return false; }
    if(j.down==null && !(p.fields&&p.fields.down)){
      // No price in the URL (e.g. plain ?calc=jumbo): use 20% of the price shown in the form.
      var shown=val('pay-price');
      if(!isNaN(shown) && shown>0) j.down=Math.round(shown*JUMBO_DOWN_PCT/100);
    }
    if(j.down!=null) setVal('pay-down', fmtWhole(j.down));
    if(j.mi!=null) setVal('pay-mi', String(j.mi));
    if(note) note.hidden=false;
    return true;
  }

  // ---- Reset to Pre-Qual Baseline (Dec 19, 2026) ----
  function calcControls(){
    return Array.prototype.slice.call(document.querySelectorAll('.calc input, .calc select'));
  }
  function currentSnapshot(){
    return snapshotInputs(calcControls().map(function(el){
      return {id:el.id||el.name, type:el.type, value:el.value, checked:el.checked};
    }));
  }
  function resetButton(){
    var b=$('baseline-reset');
    if(b) return b;
    var banner=$('agent-banner'); if(!banner) return null;
    b=document.createElement('button');
    b.type='button'; b.id='baseline-reset'; b.className='calc-btn baseline-reset';
    b.textContent=ES_PAGE?'Restablecer escenario inicial':'Reset to Pre-Qual Baseline';
    b.hidden=true;
    b.addEventListener('click', function(){
      if(!baseline) return;
      calcControls().forEach(function(el){
        var k=el.id||el.name;
        if(!baseline.hasOwnProperty(k)) return;
        if(el.type==='checkbox') el.checked=(baseline[k]==='1'); else el.value=baseline[k];
      });
      recalcAll();
      updateResetButton();
    });
    var cta=banner.querySelector('a');
    if(cta) banner.insertBefore(b, cta); else banner.appendChild(b);
    return b;
  }
  function recalcAll(){
    [['pay',runPayment],['dscr',runDSCR],['cmp',runCompare],['aff',runAfford],['refi',runRefi],['rb',runRentBuy],['heloc',runHeloc]].forEach(function(w){
      if(document.querySelector('[data-calc="'+w[0]+'"]')) w[1]();
    });
    syncLeadSummary();
  }
  function updateResetButton(){
    if(!baseline) return;
    var b=resetButton(); if(!b) return;
    var changed=!sameSnapshot(baseline, currentSnapshot());
    b.hidden=!changed;
    var banner=$('agent-banner');
    if(banner && changed) banner.hidden=false;
  }
  function setupBaseline(){
    if(!baselineWanted) { baseline=null; return; }
    baseline=currentSnapshot();
    resetButton();
    document.querySelectorAll('.calc').forEach(function(box){
      box.addEventListener('input', function(){ setTimeout(updateResetButton, 0); });
      box.addEventListener('change', function(){ setTimeout(updateResetButton, 0); });
    });
    updateResetButton();
  }


  // ---- HELOC paydown slider (two-way with the typed amount) ----
  (function(){
    var sl=$('heloc-paydown-slider'), inp=$('heloc-paydown');
    if(!sl||!inp) return;
    sl.addEventListener('input', function(){
      inp.value=String(sl.value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
      setActiveCalc('heloc');
      runHeloc();
    });
  })();

  // ---- Flyer QR code (client-side only, assets/qr.js = qrcode-generator, MIT) ----
  function qrMatrix(text){
    var lib=(typeof window!=='undefined')&&window.qrcode;
    if(!lib) return null;
    try{ if(lib.stringToBytesFuncs&&lib.stringToBytesFuncs['UTF-8']) lib.stringToBytes=lib.stringToBytesFuncs['UTF-8']; }catch(e){}
    var q=lib(0,'M');
    q.addData(String(text||''));
    q.make();
    var n=q.getModuleCount(), rows=[];
    for(var r=0;r<n;r++){ var row=[]; for(var c=0;c<n;c++) row.push(q.isDark(r,c)?1:0); rows.push(row); }
    return rows;
  }
  function drawQR(canvas, text, size){
    var m=qrMatrix(text); if(!m||!canvas) return false;
    var n=m.length, quiet=4, total=n+quiet*2;
    var scale=Math.max(1, Math.ceil(size/total));
    var px=scale*total;
    canvas.width=px; canvas.height=px;
    var ctx=canvas.getContext('2d');
    ctx.fillStyle='#ffffff'; ctx.fillRect(0,0,px,px);
    ctx.fillStyle='#000000';
    for(var r=0;r<n;r++) for(var c=0;c<n;c++) if(m[r][c]) ctx.fillRect((c+quiet)*scale,(r+quiet)*scale,scale,scale);
    return true;
  }

  // ---- Agent Custom Link Builder ----
  function wireAgentBuilder(){
    var box=$('agent-builder'); if(!box) return;
    function updateAgentLink(){
      var name=sanitizeText(rawVal('ab-name'), 60);
      var calcKey=rawVal('ab-calc')||'pay';
      var vals={};
      if(rawVal('ab-price')&&calcKey==='heloc') vals.value=rawVal('ab-price');
      else if(rawVal('ab-price')) vals.price=rawVal('ab-price');
      if(rawVal('ab-tax')) vals.tax=rawVal('ab-tax');
      if(rawVal('ab-hoa')) vals.hoa=rawVal('ab-hoa');
      if(rawVal('ab-rent')&&calcKey==='dscr') vals.rent=rawVal('ab-rent');
      var tr={};
      if(name){
        tr.agent=name;
        var sl=slugify(name);
        if(sl) tr.utm_source='agent-'+sl;
      }
      if(rawVal('ab-campaign')) tr.utm_campaign=rawVal('ab-campaign');
      var propLabel=sanitizeText(rawVal('ab-prop'), 80);
      if(propLabel) tr.prop=propLabel;
      var url=buildShareUrl(PAGE_BASE, calcKey, vals, tr);
      if($('ab-output')) $('ab-output').value=url;
      if($('ab-banner-preview')){
        var btxt2=bannerText(name, propLabel, ES_PAGE);
        $('ab-banner-preview').textContent=btxt2
          ? ((ES_PAGE?'Vista previa del banner: "':'Banner preview: "')+btxt2+'"')
          : (ES_PAGE?'Ingrese su nombre para agregar un banner con su nombre y el de George para su comprador.':'Enter your name to add a co-brand banner for your buyer.');
      }
    }
    box.addEventListener('input', updateAgentLink);
    box.addEventListener('change', updateAgentLink);
    var copyBtn=$('ab-copy');
    if(copyBtn) copyBtn.addEventListener('click', function(){
      updateAgentLink();
      if($('ab-output')) copyText($('ab-output').value, copyBtn, tr2('Link copied!','¡Enlace copiado!'), tr2('Link copied to clipboard','¡¡Enlace copiado al portapapeles!').replace('¡¡','¡'));
    });
    var qrBtn=$('ab-qr');
    if(qrBtn) qrBtn.addEventListener('click', function(){
      updateAgentLink();
      var url=$('ab-output')?$('ab-output').value:'';
      var wrap=$('ab-qr-preview'), cv=$('ab-qr-canvas');
      var st=$('ab-qr-status');
      if(!cv||!drawQR(cv, url, 640)){
        if(wrap) wrap.hidden=false;
        if(st) st.textContent=ES_PAGE?'No se pudo generar el código QR.':'Could not generate the QR code.';
        return;
      }
      if(wrap) wrap.hidden=false;
      var lbl=$('ab-qr-url'); if(lbl) lbl.textContent=url;
      var dl=$('ab-qr-download');
      if(dl){
        try{ dl.href=cv.toDataURL('image/png'); }catch(e){}
        var nm=slugify(rawVal('ab-prop')||rawVal('ab-name')||'calculator');
        dl.setAttribute('download', 'flyer-qr-'+(nm||'calculator')+'.png');
      }
      if(st) st.textContent=ES_PAGE?'Escanee el código para abrir este escenario.':'Scan the code to open this scenario.';
    });
    updateAgentLink();
  }

  // ---- Lead Capture Form (Cloudflare Worker + clean mailto fallback) ----
  function wireLeadForm(){
    var form=$('lead-form'); if(!form) return;
    var sel=$('lead-calc');
    if(sel) sel.addEventListener('change', syncLeadSummary);

    form.addEventListener('submit', function(e){
      e.preventDefault();
      syncLeadSummary();
      var status=$('lead-status'), fallback=$('lead-fallback'), btn=$('lead-submit');
      if(fallback) fallback.hidden=true;
      var name=sanitizeText(rawVal('lead-name'), 80);
      var email=sanitizeText(rawVal('lead-email'), 120);
      var phone=sanitizeText(rawVal('lead-phone'), 40);
      var notes=sanitizeText(rawVal('lead-notes'), 600);
      var honey=rawVal('lead-company-website');
      if(!name||!email||email.indexOf('@')<1){
        if(status){ status.textContent=tr2('Please enter your name and a valid email address.','Por favor ingrese su nombre y un correo electrónico válido.'); status.className='lead-status err'; }
        return;
      }
      var payload={
        name:name, email:email, phone:phone, notes:notes,
        company_website:honey,
        active_calc:rawVal('lead-active-calc'),
        scenario_summary:rawVal('lead-scenario-input'),
        agent:rawVal('lead-agent'),
        utm_source:rawVal('lead-utm-source'),
        utm_medium:rawVal('lead-utm-medium'),
        utm_campaign:rawVal('lead-utm-campaign'),
        page_url:rawVal('lead-page-url')
      };
      if(ES_PAGE){
        payload.active_calc='[Español] '+(payload.active_calc||'');
        payload.scenario_summary='[Español] '+(payload.scenario_summary||'');
      }
      var endpoint=window.GS_LEAD_ENDPOINT||form.getAttribute('data-endpoint')||'';

      function showFallback(){
        var subj=(ES_PAGE?'[Website Calculator Lead] [Español] ':'[Website Calculator Lead] ')+payload.active_calc+' - '+payload.name;
        var bodyLines=[
          (ES_PAGE?'Source: georgeseeley.com/es/calculadoras.html':'Source: georgeseeley.com/calculators.html'),
          'Calculator: '+payload.active_calc,
          'Referring Agent: '+(payload.agent||'None'),
          'UTM Source: '+(payload.utm_source||'direct'),
          'UTM Medium: '+(payload.utm_medium||'none'),
          'UTM Campaign: '+(payload.utm_campaign||'none'),
          '',
          'Name: '+payload.name,
          'Email: '+payload.email,
          'Phone: '+(payload.phone||'Not provided'),
          'Notes: '+(payload.notes||'None'),
          '',
          'Scenario:',
          payload.scenario_summary
        ];
        var bodyTxt=bodyLines.join('\n');
        var mailLink=$('lead-mailto');
        if(mailLink) mailLink.href='mailto:gseeley@plmnow.com?subject='+encodeURIComponent(subj)+'&body='+encodeURIComponent(bodyTxt);
        var copyBtn=$('lead-copy-scenario');
        if(copyBtn) copyBtn.onclick=function(){ copyText(subj+'\n\n'+bodyTxt, copyBtn, tr2('Copied!','¡Copiado!'), tr2('Scenario copied to clipboard','Escenario copiado al portapapeles')); };
        if(status){ status.textContent=tr2('Direct web submit is not active yet — use one click below to email George with your numbers pre-filled:','El envío directo aún no está activo; use un clic abajo para enviar un correo a George con sus números precargados:'); status.className='lead-status'; }
        if(fallback) fallback.hidden=false;
      }

      if(!endpoint){ showFallback(); return; }
      if(btn){ btn.disabled=true; btn.textContent=tr2('Sending...','Enviando...'); }
      if(status){ status.textContent=tr2('Sending your scenario to George...','Enviando su escenario a George...'); status.className='lead-status'; }

      fetch(endpoint, {
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify(payload)
      }).then(function(res){
        if(!res.ok) throw new Error('HTTP '+res.status);
        return res.json().catch(function(){ return {ok:true}; });
      }).then(function(){
        if(status){ status.textContent=tr2('Sent! George will review your scenario and follow up shortly.','¡Enviado! George revisará su escenario y se comunicará pronto.'); status.className='lead-status ok'; }
        form.reset();
        syncLeadSummary();
      }).catch(function(){
        showFallback();
      }).finally(function(){
        if(btn){ btn.disabled=false; btn.textContent=tr2('Send Scenario to George','Enviar escenario a George'); }
      });
    });
  }

  // ---- Wire all calculators + share/send buttons ----
  applyUrlParams();

  var wiring=[
    ['pay',runPayment], ['dscr',runDSCR], ['cmp',runCompare],
    ['aff',runAfford], ['refi',runRefi], ['rb',runRentBuy], ['heloc',runHeloc]
  ];
  wiring.forEach(function(w){
    var key=w[0], fn=w[1];
    var form=document.querySelector('[data-calc="'+key+'"]'); if(!form) return;
    form.addEventListener('input', function(){ setActiveCalc(key); fn(); });
    form.addEventListener('change', function(){ setActiveCalc(key); fn(); });
    form.addEventListener('submit', function(e){ e.preventDefault(); setActiveCalc(key); fn(); });
    fn();
  });
  setupBaseline();

  document.querySelectorAll('[data-share-calc]').forEach(function(btn){
    btn.addEventListener('click', function(){
      var key=btn.getAttribute('data-share-calc');
      var url=buildShareUrl(PAGE_BASE, key, getCalcValues(key), tracking);
      copyText(url, btn, tr2('Link copied!','¡Enlace copiado!'), tr2('Link copied to clipboard','¡Enlace copiado al portapapeles!'));
    });
  });

  document.querySelectorAll('[data-send-calc]').forEach(function(btn){
    btn.addEventListener('click', function(){
      var key=btn.getAttribute('data-send-calc');
      setActiveCalc(key);
      var sec=$('lead-capture');
      if(sec) sec.scrollIntoView({behavior:'smooth', block:'start'});
      var nm=$('lead-name'); if(nm) setTimeout(function(){ nm.focus(); }, 350);
    });
  });

  wireAgentBuilder();
  wireLeadForm();
  (function(){
    var boxes=CMP_LOANS.map(function(k){ return $('cmp-show-'+k); }).filter(Boolean);
    if(!boxes.length) return;
    var lastChecked=boxes.filter(function(b){ return b.checked; })[0]||boxes[0];
    boxes.forEach(function(b){
      b.addEventListener('change', function(){
        var hint=$('cmp-pick-hint');
        var any=boxes.some(function(x){ return x.checked; });
        if(!any){ b.checked=true; if(hint) hint.hidden=false; }
        else if(hint) hint.hidden=true;
        setActiveCalc('cmp');
        runCompare();
      });
    });
  })();

})(typeof window!=='undefined'?window:this);
