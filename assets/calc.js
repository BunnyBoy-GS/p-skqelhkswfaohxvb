/* Client-side estimate tools. Nothing is sent anywhere: all math runs in the browser.
   No default rate is provided; every rate is entered by the user. */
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
  if(typeof document==='undefined') return;
  var usd=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0});
  var usd2=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:2});
  function $(id){return document.getElementById(id);}
  function val(id){var el=$(id); if(!el) return NaN; var v=String(el.value).replace(/[$,%\s,]/g,''); return v===''?NaN:parseFloat(v);}
  function opt(id){var v=val(id); return isNaN(v)?0:v;}
  function row(label,value,strong){return '<div class="res-row'+(strong?' strong':'')+'"><span>'+label+'</span><b>'+value+'</b></div>';}
  function show(id,htmlStr,isErr){var el=$(id); el.className='results'+(isErr?' err':''); el.innerHTML=htmlStr;}
  function need(id,fields){
    for(var i=0;i<fields.length;i++){ if(isNaN(val(fields[i][0]))){ show(id,'<p class="hint">Enter '+fields[i][1]+' to see an estimate.</p>'); return false; } }
    return true;
  }
  var NOTE='<p class="fine">Estimate only, not a loan offer or approval. Results use only the numbers you enter.</p>';

  function runPayment(){
    if(!need('res-pay',[['pay-price','a home price'],['pay-down','a down payment'],['pay-rate','an interest rate']])) return;
    var r=calcPayment({price:val('pay-price'),down:val('pay-down'),rate:val('pay-rate'),years:val('pay-term'),
      taxYear:opt('pay-tax'),insYear:opt('pay-ins'),hoa:opt('pay-hoa'),mi:opt('pay-mi')});
    if(r.error) return show('res-pay','<p class="hint">'+r.error+'</p>',true);
    show('res-pay',
      row('Estimated total monthly payment',usd2.format(r.total),true)+
      row('Principal &amp; interest',usd2.format(r.pi))+row('Property taxes',usd2.format(r.tax))+
      row('Homeowners insurance',usd2.format(r.ins))+row('HOA dues',usd2.format(r.hoa))+row('Mortgage insurance',usd2.format(r.mi))+
      row('Loan amount',usd.format(r.loan))+row('Loan-to-value',r.ltv.toFixed(1)+'%')+
      row('Total interest over the full term',usd.format(r.totalInterest))+NOTE);
  }
  function runAfford(){
    if(!need('res-aff',[['aff-income','your gross monthly income'],['aff-debts','your monthly debt payments (0 if none)'],['aff-dti','a debt-to-income percentage'],['aff-rate','an interest rate']])) return;
    var r=calcAfford({income:val('aff-income'),debts:val('aff-debts'),dti:val('aff-dti'),rate:val('aff-rate'),years:val('aff-term'),
      down:opt('aff-down'),taxIns:opt('aff-taxins'),hoa:opt('aff-hoa'),mi:opt('aff-mi')});
    if(r.error) return show('res-aff','<p class="hint">'+r.error+'</p>',true);
    show('res-aff',
      row('Rough price range ceiling',usd.format(r.price),true)+
      row('Maximum monthly housing budget',usd2.format(r.maxTotal))+
      row('Left for principal &amp; interest',usd2.format(r.maxPI))+
      row('Supportable loan amount',usd.format(r.loan))+
      '<p class="fine">This is a rough budget based on the debt-to-income percentage you chose. Actual qualification depends on the program, credit, income documentation, assets, and the property. Taxes, insurance, HOA, and mortgage insurance are the fixed monthly amounts you entered.</p>'+NOTE);
  }
  function runRefi(){
    if(!need('res-refi',[['refi-balance','your current loan balance'],['refi-curpi','your current monthly principal &amp; interest'],['refi-rem','years remaining on your current loan'],['refi-rate','a new interest rate'],['refi-term','a new term'],['refi-closing','estimated closing costs (0 if none)']])) return;
    var r=calcRefi({balance:val('refi-balance'),curPI:val('refi-curpi'),remYears:val('refi-rem'),newRate:val('refi-rate'),newYears:val('refi-term'),
      closing:val('refi-closing'),rollIn:$('refi-roll').checked});
    var be=r.breakEvenMonths===null?'No monthly savings at these numbers':(r.breakEvenMonths.toFixed(0)+' months ('+(r.breakEvenMonths/12).toFixed(1)+' years)');
    var cmp=r.diff>=0?('Total payments are about '+usd.format(r.diff)+' lower with the refinance'):('Total payments are about '+usd.format(-r.diff)+' higher with the refinance');
    show('res-refi',
      row('New monthly principal &amp; interest',usd2.format(r.newPI),true)+
      row('Change in monthly P&amp;I',(r.savings>=0?'-':'+')+usd2.format(Math.abs(r.savings)))+
      row('Break-even on closing costs',be)+
      row('New loan amount',usd.format(r.newLoan))+
      row('Total payments if you keep your loan',usd.format(r.keepTotal))+
      row('Total payments with the refinance',usd.format(r.refiTotal))+
      '<p class="fine">'+cmp+' over the full terms entered. This does not account for taxes, escrow, how long you will keep the loan, changes in term length, or the time value of money. Closing costs are your own estimate.</p>'+NOTE);
  }
  function runRentBuy(){
    if(!need('res-rb',[['rb-rent','your monthly rent'],['rb-price','a home price'],['rb-down','a down payment'],['rb-rate','an interest rate'],['rb-years','how many years you would stay']])) return;
    var r=calcRentBuy({rent:val('rb-rent'),rentGrowth:opt('rb-rentg'),price:val('rb-price'),down:val('rb-down'),rate:val('rb-rate'),years:val('rb-term'),
      taxYear:opt('rb-tax'),insYear:opt('rb-ins'),hoa:opt('rb-hoa'),maintPct:opt('rb-maint'),appreciation:opt('rb-appr'),sellPct:opt('rb-sell'),
      closing:opt('rb-closing'),stayYears:val('rb-years')});
    if(r.error) return show('res-rb','<p class="hint">'+r.error+'</p>',true);
    var msg=r.diff>=0?('Over '+r.N+' years, owning comes out about '+usd.format(r.diff)+' lower in net cost than renting, using your assumptions.'):('Over '+r.N+' years, renting comes out about '+usd.format(-r.diff)+' lower in cost than owning, using your assumptions.');
    show('res-rb',
      row('Total rent paid',usd.format(r.rent),true)+
      row('Net cost of owning (after sale proceeds)',usd.format(r.ownNet),true)+
      row('Monthly principal &amp; interest',usd2.format(r.pi))+
      row('Assumed home value at the end',usd.format(r.value))+
      row('Estimated cash back at sale, after costs and loan payoff',usd.format(r.proceeds))+
      '<p class="fine">'+msg+' Leave optional boxes blank to treat them as zero. This simple comparison ignores what your down payment could earn elsewhere, tax effects, and market changes, so treat it as one input, not a recommendation.</p>'+NOTE);
  }
  var wiring=[['pay',runPayment],['aff',runAfford],['refi',runRefi],['rb',runRentBuy]];
  wiring.forEach(function(w){
    var form=document.querySelector('[data-calc="'+w[0]+'"]'); if(!form) return;
    form.addEventListener('input',w[1]); form.addEventListener('change',w[1]);
    form.addEventListener('submit',function(e){e.preventDefault(); w[1]();});
    w[1]();
  });
})(typeof window!=='undefined'?window:this);
