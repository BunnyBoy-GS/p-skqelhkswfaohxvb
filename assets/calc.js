/* Client-side estimate tools. Nothing is sent anywhere: all math runs in the browser.
   Fields start with clearly labeled EXAMPLE values (including an example rate, not a quoted or current rate). The visitor can change any of them. */
(function(root){
  'use strict';
  // ---- core math ----
  function monthlyRate(ratePct){ return ratePct/1200; }
  // Monthly principal-and-interest payment (standard fixed-rate amortization)
  function pmt(principal, ratePct, years){
    var n=Math.round(years*12), r=monthlyRate(ratePct);
    if(!(principal>0)||!(n>0)) return 0;
    if(r===0) return principal/n;
    return principal*r/(1-Math.pow(1+r,-n));
  }
  // Loan amount supportable by a given monthly P&I payment
  function pv(payment, ratePct, years){
    var n=Math.round(years*12), r=monthlyRate(ratePct);
    if(!(payment>0)||!(n>0)) return 0;
    if(r===0) return payment*n;
    return payment*(1-Math.pow(1+r,-n))/r;
  }
  // Remaining balance after k payments
  function balanceAfter(principal, ratePct, years, k){
    var n=Math.round(years*12), r=monthlyRate(ratePct);
    if(k>=n) return 0;
    if(r===0) return principal*(1-k/n);
    var p=pmt(principal,ratePct,years);
    return principal*Math.pow(1+r,k)-p*(Math.pow(1+r,k)-1)/r;
  }
  function round2(x){ return Math.round((x+Number.EPSILON)*100)/100; }

  // ---- calculators (pure functions, easy to test) ----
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

  var API={pmt:pmt,pv:pv,balanceAfter:balanceAfter,round2:round2,calcPayment:calcPayment,calcAfford:calcAfford,calcRefi:calcRefi,calcRentBuy:calcRentBuy};
  if(typeof module!=='undefined'&&module.exports){ module.exports=API; }
  root.PLCalc=API;

  // ---- UI wiring (browser only) ----
  // The results panels are rendered in the page HTML (labels + dashes + fine print); this code only fills in the values and the status line,
  // so a panel never collapses to a placeholder: missing or invalid input shows dashes in the same layout.
  if(typeof document==='undefined') return;
  var usd=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0});
  var usd2=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:2});
  function $(id){return document.getElementById(id);}
  function val(id){var el=$(id); if(!el) return NaN; var v=String(el.value).replace(/[$,%\s,]/g,''); return v===''?NaN:parseFloat(v);}
  function opt(id){var v=val(id); return isNaN(v)?0:v;}
  var OK='Results update as you type.';
  function setRes(id,vals,status,isErr){
    var el=$(id), bs=el.querySelectorAll('.res-row b'), h=el.querySelector('.hint');
    for(var i=0;i<bs.length;i++) bs[i].textContent=(vals&&vals[i]!=null)?vals[i]:'\u2014';
    h.textContent=status; el.classList.toggle('err',!!isErr);
  }
  function missing(fields){
    for(var i=0;i<fields.length;i++){ if(isNaN(val(fields[i][0]))) return 'Enter '+fields[i][1]+' to see an estimate.'; }
    return null;
  }
  function runPayment(){
    var m=missing([['pay-price','a home price'],['pay-down','a down payment'],['pay-rate','an interest rate']]);
    if(m) return setRes('res-pay',null,m);
    var r=calcPayment({price:val('pay-price'),down:val('pay-down'),rate:val('pay-rate'),years:val('pay-term'),
      taxYear:opt('pay-tax'),insYear:opt('pay-ins'),hoa:opt('pay-hoa'),mi:opt('pay-mi')});
    if(r.error) return setRes('res-pay',null,r.error,true);
    setRes('res-pay',[usd2.format(r.total),usd2.format(r.pi),usd2.format(r.tax),usd2.format(r.ins),usd2.format(r.hoa),usd2.format(r.mi),
      usd.format(r.loan),r.ltv.toFixed(1)+'%',usd.format(r.totalInterest)],OK);
  }
  function runAfford(){
    var m=missing([['aff-income','your gross monthly income'],['aff-debts','your monthly debt payments (0 if none)'],['aff-dti','a debt-to-income percentage'],['aff-rate','an interest rate']]);
    if(m) return setRes('res-aff',null,m);
    var r=calcAfford({income:val('aff-income'),debts:val('aff-debts'),dti:val('aff-dti'),rate:val('aff-rate'),years:val('aff-term'),
      down:opt('aff-down'),taxIns:opt('aff-taxins'),hoa:opt('aff-hoa'),mi:opt('aff-mi')});
    if(r.error) return setRes('res-aff',null,r.error,true);
    setRes('res-aff',[usd.format(r.price),usd2.format(r.maxTotal),usd2.format(r.maxPI),usd.format(r.loan)],OK);
  }
  function runRefi(){
    var m=missing([['refi-balance','your current loan balance'],['refi-curpi','your current monthly principal & interest'],['refi-rem','years remaining on your current loan'],['refi-rate','a new interest rate'],['refi-term','a new loan term'],['refi-closing','estimated closing costs (0 if none)']]);
    if(m) return setRes('res-refi',null,m);
    var r=calcRefi({balance:val('refi-balance'),curPI:val('refi-curpi'),remYears:val('refi-rem'),newRate:val('refi-rate'),newYears:val('refi-term'),
      closing:val('refi-closing'),rollIn:$('refi-roll').checked});
    var be=r.breakEvenMonths===null?'No monthly savings at these numbers':(r.breakEvenMonths.toFixed(0)+' months ('+(r.breakEvenMonths/12).toFixed(1)+' years)');
    var cmp=r.diff>=0?('Total payments are about '+usd.format(r.diff)+' lower with the refinance'):('Total payments are about '+usd.format(-r.diff)+' higher with the refinance');
    setRes('res-refi',[usd2.format(r.newPI),(r.savings>=0?'-':'+')+usd2.format(Math.abs(r.savings)),be,usd.format(r.newLoan),usd.format(r.keepTotal),usd.format(r.refiTotal)],cmp+' over the full terms entered.');
  }
  function runRentBuy(){
    var m=missing([['rb-rent','your monthly rent'],['rb-price','a home price'],['rb-down','a down payment'],['rb-rate','an interest rate'],['rb-years','how many years you would stay']]);
    if(m) return setRes('res-rb',null,m);
    var r=calcRentBuy({rent:val('rb-rent'),rentGrowth:opt('rb-rentg'),price:val('rb-price'),down:val('rb-down'),rate:val('rb-rate'),years:val('rb-term'),
      taxYear:opt('rb-tax'),insYear:opt('rb-ins'),hoa:opt('rb-hoa'),maintPct:opt('rb-maint'),appreciation:opt('rb-appr'),sellPct:opt('rb-sell'),
      closing:opt('rb-closing'),stayYears:val('rb-years')});
    if(r.error) return setRes('res-rb',null,r.error,true);
    var msg=r.diff>=0?('Over '+r.N+' years, owning comes out about '+usd.format(r.diff)+' lower in net cost than renting, using your assumptions.'):('Over '+r.N+' years, renting comes out about '+usd.format(-r.diff)+' lower in cost than owning, using your assumptions.');
    setRes('res-rb',[usd.format(r.rent),usd.format(r.ownNet),usd2.format(r.pi),usd.format(r.value),usd.format(r.proceeds)],msg);
  }
  var wiring=[['pay',runPayment],['aff',runAfford],['refi',runRefi],['rb',runRentBuy]];
  wiring.forEach(function(w){
    var form=document.querySelector('[data-calc="'+w[0]+'"]'); if(!form) return;
    form.addEventListener('input',w[1]); form.addEventListener('change',w[1]);
    form.addEventListener('submit',function(e){e.preventDefault(); w[1]();});
    w[1]();
  });
})(typeof window!=='undefined'?window:this);
