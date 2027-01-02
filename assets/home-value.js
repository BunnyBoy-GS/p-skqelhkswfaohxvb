(function(){
  var data = null;
  var form = document.getElementById("hv-form");
  var zipEl = document.getElementById("hv-zip");
  var statusEl = document.getElementById("hv-status");
  var results = document.getElementById("hv-results");
  function money(n){
    if (n == null || !isFinite(n)) return "";
    var rounded = Math.round(n);
    var sign = rounded < 0 ? "-" : "";
    return sign + "$" + Math.abs(rounded).toLocaleString("en-US");
  }
  function parseMoney(el){
    var s = String(el.value || "").replace(/[$,\s]/g, "");
    if (!s) return null;
    var n = Number(s);
    return isFinite(n) ? n : null;
  }
  function showStatus(msg){
    statusEl.hidden = !msg;
    statusEl.textContent = msg || "";
  }
  function setState(st){
    var sel = document.getElementById("hv-state");
    if (st === "AZ" || st === "TX") sel.value = st;
    else if (st) sel.value = "OTHER";
    updatePaths();
  }
  function updatePaths(){
    var st = document.getElementById("hv-state").value;
    var owner = document.getElementById("hv-owner-paths");
    var note = document.getElementById("hv-owner-note");
    owner.hidden = st === "OTHER";
    note.hidden = st !== "OTHER";
    refreshLinks();
  }
  function intakeUrl(purpose){
    var q = new URLSearchParams();
    q.set("purpose", purpose);
    q.set("source", "calculator");
    var zip = String(zipEl.value || "").replace(/\D/g, "").slice(0, 5);
    if (/^\d{5}$/.test(zip)) q.set("zip", zip);
    var city = String(document.getElementById("hv-city").value || "").trim();
    if (city && !/\d/.test(city)) q.set("city", city.slice(0, 60));
    var st = document.getElementById("hv-state").value;
    if (st === "AZ" || st === "TX" || st === "OTHER") q.set("state", st);
    var value = parseMoney(document.getElementById("hv-value"));
    if (value != null && value > 0) q.set("price", String(Math.round(value)));
    return "intake.html?" + q.toString();
  }
  function refreshLinks(){
    var map = {"hv-cashout":"cash_out_refi","hv-heloc":"heloc","hv-buy":"purchase","hv-dscr":"dscr"};
    Object.keys(map).forEach(function(id){
      var a = document.getElementById(id);
      if (a) a.href = intakeUrl(map[id]);
    });
  }
  function recalc(){
    var value = parseMoney(document.getElementById("hv-value"));
    var bal = parseMoney(document.getElementById("hv-balance"));
    var eq = document.getElementById("hv-equity-out");
    if (value == null) eq.textContent = "Add a home value to see your equity.";
    else if (bal == null) eq.textContent = "Add your mortgage balance, or 0 if you own the home outright.";
    else eq.textContent = "Estimated equity: " + money(value - bal);
    var rent = parseMoney(document.getElementById("hv-rent"));
    var costs = parseMoney(document.getElementById("hv-costs"));
    var cash = document.getElementById("hv-cash-out");
    if (rent == null) cash.textContent = "Add the monthly rent to see your cash flow.";
    else if (costs == null) cash.textContent = "Add your monthly costs to see your cash flow.";
    else cash.textContent = "Estimated monthly cash flow: " + money(rent - costs);
    refreshLinks();
  }
  function applyZip(){
    var zip = String(zipEl.value || "").replace(/\D/g, "");
    zipEl.value = zip.slice(0, 5);
    if (!/^\d{5}$/.test(zipEl.value)) {
      showStatus("Could you check that ZIP code? It should be 5 digits. You can also fill in your own numbers below.");
      results.hidden = true;
      return;
    }
    results.hidden = false;
    if (!data) {
      showStatus("I couldn't load the numbers just now, but you can fill in your own below.");
      return;
    }
    var rec = data.zips[zipEl.value];
    document.getElementById("hv-month").textContent = (data.label || "");
    if (!rec) {
      document.getElementById("hv-city").value = "";
      document.getElementById("hv-state").value = "";
      document.getElementById("hv-value").value = "";
      document.getElementById("hv-rent").value = "";
      updatePaths();
      document.getElementById("hv-place").textContent = "ZIP " + zipEl.value;
      document.getElementById("hv-value-display").textContent = "Not available";
      document.getElementById("hv-rent-display").textContent = "Not available";
      showStatus("I don't have numbers for that ZIP code. You can fill in your own below.");
      recalc();
      return;
    }
    var city = rec[0] || "";
    var st = rec[1] || "";
    var value = rec[2];
    var rent = rec[3];
    document.getElementById("hv-place").textContent = (city ? city + ", " : "") + (st ? st + " " : "") + zipEl.value;
    document.getElementById("hv-value-display").textContent = value == null ? "Not available" : money(value);
    document.getElementById("hv-rent-display").textContent = rent == null ? "Not available" : money(rent);
    if (city) document.getElementById("hv-city").value = city;
    if (st) setState(st);
    if (value != null) document.getElementById("hv-value").value = money(value);
    else document.getElementById("hv-value").value = "";
    if (rent != null) document.getElementById("hv-rent").value = money(rent);
    else document.getElementById("hv-rent").value = "";
    var msgs = [];
    if (value == null) msgs.push("I don't have a home value for that ZIP code. You can fill in your own below.");
    if (rent == null) msgs.push("I don't have rent figures for that ZIP code. You can fill in your own below.");
    showStatus(msgs.join(" "));
    recalc();
  }
  form.addEventListener("submit", function(e){ e.preventDefault(); applyZip(); });
  ["hv-value","hv-balance","hv-rent","hv-costs","hv-city","hv-state"].forEach(function(id){
    document.getElementById(id).addEventListener("input", recalc);
    document.getElementById(id).addEventListener("change", function(){
      if (id === "hv-state") updatePaths();
      else recalc();
    });
  });
  fetch("data/zillow-zip.json").then(function(r){
    if (!r.ok) throw new Error("bad");
    return r.json();
  }).then(function(j){ data = j; }).catch(function(){ data = null; });
  updatePaths();
  recalc();
})();
