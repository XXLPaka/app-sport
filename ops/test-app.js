// Tests de l'app, hors ligne : durees de seance, conseil de charge, saisie, migration.
//   node ops/test-app.js
const http = require("http"), fs = require("fs"), path = require("path");
const { chromium } = require("C:/Boulot/Lupio/Lupio Claude/lupio/node_modules/playwright");
const ROOT = path.resolve(__dirname, ".."), OUT = path.join(ROOT, "ops");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "application/javascript", ".json": "application/json", ".png": "image/png" };
let fails = 0;
const check = (l, c, x) => { console.log((c ? "  OK   " : "  FAIL ") + l + (x !== undefined ? "  → " + JSON.stringify(x) : "")); if (!c) fails++; };
// Dates relatives a aujourd hui : le conseil de charge tient compte du temps ecoule,
// des dates figees feraient passer les fixtures pour une reprise apres coupure.
const ymd = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const ago = n => { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d); };
// jour d une semaine passee : w semaines en arriere, off jours apres son lundi
const weekAgo = (w, off) => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7) - 7 * w + (off || 0)); return ymd(d); };
const DAYS = [ago(24), ago(17), ago(10), ago(3)];

const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
  const f = path.join(ROOT, p);
  if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "Content-Type": TYPES[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
});

(async () => {
  await new Promise(r => srv.listen(8767, r));
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error" && !/favicon|supabase|ERR_/.test(m.text())) errors.push(m.text()); });
  await page.goto("http://localhost:8767/");

  console.log("\n[1] Duree des seances (45 min annonces)");
  const durs = await page.evaluate(() => SESSIONS.filter(s => s.tag === "gym").map(s => {
    let t = 0;
    buildSteps(s).forEach(x => { t += (x.e.work ? x.e.work * (x.e.perSide ? 2 : 1) : (x.e.n === "Échauffement" ? 190 : 40)) + x.rest; });
    return { nom: s.name.split(" —")[0], min: Math.round(t / 60) };
  }));
  durs.forEach(d => check(`${d.nom} : ${d.min} min`, d.min <= 45, d.min));

  console.log("\n[2] Conseil de charge");
  await page.evaluate(() => { window.advise_ = advise; });
  const advise = (exo, rows, days) => page.evaluate(([n, rows, days]) => {
    DB.check = {};
    DB.loads[n] = rows.map((r, i) => Object.assign({ d: days[days.length - rows.length + i] }, r));
    let e = null;
    SESSIONS.forEach(s => s.blocks.forEach(b => b.exos.forEach(x => { if (x.n === n) e = x; })));
    if (!e) return { t: "EXO INTROUVABLE: " + n, k: "?" };
    const a = advise_(e);
    return { t: a && a.t, k: a && a.k, s: a && a.s };
  }, [exo, rows, days || DAYS]);

  let r;
  r = await advise("Squat barre", [{ w: 40, rs: [5, 5, 5, 5], p: 0 }]);
  check("force 4x5 bouclees -> +2,5 kg", r.k === "up" && /42,5 kg/.test(r.t), r.t);
  r = await advise("Squat barre", [{ w: 40, rs: [5, 5, 5, 4] }]);
  check("une serie ratee -> meme charge", r.k === "hold" && /40 kg/.test(r.t), r.t);
  r = await advise("Rowing appuyé", [{ w: 60, rs: [8, 8, 8, 8] }]);
  check("haut de fourchette 6-8 -> +2,5 kg", r.k === "up" && /62,5 kg/.test(r.t), r.t);
  r = await advise("Rowing appuyé", [{ w: 60, rs: [6, 6, 6, 6] }]);
  check("bas de fourchette -> on monte les reps", r.k === "hold" && /6-8/.test(r.s), r.s);
  r = await advise("Rowing appuyé", [{ w: 60, rs: [8, 8, 8, 8], p: 5 }]);
  check("douleur orange -> -20 % malgre la cible bouclee", r.k === "down" && /48 kg/.test(r.t), r.t);
  r = await advise("Rowing appuyé", [{ w: 60, rs: [7, 7], p: 7 }]);
  check("douleur rouge -> stop et consultation", r.k === "down" && /consultation/.test(r.s), r.t);
  r = await advise("Box jump", [{ rs: [3, 3, 3, 3] }]);
  check("explosivite -> progression en hauteur", r.k === "hold" && /hauteur de la box/.test(r.s), r.t);
  r = await advise("Med ball rotation", [{ rs: [5, 5, 5, 5, 5] }]);
  check("med ball -> on cherche la vitesse", r.k === "hold" && /VITESSE/.test(r.s), r.t);
  r = await advise("Pronation lourde (kiné)", [{ w: 8, rs: [10, 10, 10] }]);
  check("exo kine -> jamais de course a la charge", r.k === "hold" && /Qualité/.test(r.t), r.t);
  r = await advise("Tractions volume", [{ w: 0, rs: [10, 10, 10, 10] }]);
  check("poids de corps boucle -> ajoute une rep", r.k === "up" && /1 rep/.test(r.t), r.t);
  r = await advise("Tractions lestées", [{ w: 14.4, rs: [5, 5, 5, 5, 5] }]);
  check("tractions lestees 5x5 -> +1,25 kg", r.k === "up" && /15,7 kg/.test(r.t), r.t);
  r = await advise("RDL barre", [{ w: 50, rs: [8, 8, 8, 8] }]);
  check("RDL renomme, fourchette bouclee -> +2,5 kg", r.k === "up" && /52,5 kg/.test(r.t), r.t);
  r = await advise("Rowing appuyé", [{ w: 24, rs: [7, 7, 7, 7] }, { w: 24, rs: [7, 6, 7, 7] }, { w: 24, rs: [7, 7, 6, 7] }]);
  check("3 seances bloquees -> -10 %", r.k === "down" && /21,5 kg/.test(r.t), r.t);
  r = await advise("Rowing appuyé", [{ w: 24 }]);
  check("reps non notees -> l app le reclame", r.k === "info" && /Note tes reps/.test(r.t), r.t);
  r = await advise("Squat barre", [{ w: 70, rs: [5, 5, 5, 5] }], [ago(30)]);
  check("reprise apres coupure -> on refait la meme charge", r.k === "hold" && /Reprends à 70 kg/.test(r.t), r.t);

  const dlref = await page.evaluate(([dNorm, dDl]) => {
    let e = null;
    SESSIONS.forEach(s => s.blocks.forEach(b => b.exos.forEach(x => { if (x.n === "Squat barre") e = x; })));
    DB.loads["Squat barre"] = [{ d: dNorm, w: 75, rs: [5, 5, 5, 5] }, { d: dDl, w: 55, rs: [5, 5] }];
    const p = dDl.split("-");
    DB.check = {}; DB.check[weekKey(new Date(+p[0], +p[1] - 1, +p[2]))] = { dl: 1 };
    const a = advise(e);
    DB.check = {};
    return { t: a.t, k: a.k };
  }, [weekAgo(2, 2), weekAgo(1, 1)]);
  // 75 kg est la derniere charge normale : l app doit s y referer, jamais aux 55 kg de la decharge
  check("la semaine de decharge ne sert pas de reference", /75 kg|77,5 kg/.test(dlref.t) && !/55/.test(dlref.t), dlref.t);

  console.log("\n[3] Migration des exos renommes (Bloc 2 -> Bloc 3)");
  await page.evaluate(() => localStorage.setItem("bloc2-loads", JSON.stringify({
    v: 2,
    loads: {
      "Leg curl (ph.1) / RDL technique (ph.2)": [{ d: "2026-10-16", w: 40, rs: [10, 10, 10] }],
      "Chop câble (ph.2) / Pallof marché (ph.1)": [{ d: "2026-10-02", w: 23 }],
    },
    sess: {}, coach: { "Leg curl (ph.1) / RDL technique (ph.2)": { note: "consigne historique" } },
  })));
  await page.reload();
  const mig = await page.evaluate(() => ({
    rdl: DB.loads["RDL barre"], chop: DB.loads["Chop câble"],
    vieux: Object.keys(DB.loads).filter(k => /ph\.1/.test(k)).length,
    coach: DB.coach["RDL barre"] && DB.coach["RDL barre"].note,
  }));
  check("historique du RDL repris sous le nouveau nom", !!(mig.rdl && mig.rdl[0].w === 40), mig.rdl);
  check("historique du chop repris", !!(mig.chop && mig.chop[0].w === 23), mig.chop);
  check("plus aucun ancien nom", mig.vieux === 0, mig.vieux);
  check("consigne du coach suivie", mig.coach === "consigne historique", mig.coach);

  console.log("\n[4] Saisie pendant la seance et persistance");
  await page.evaluate(() => { localStorage.removeItem("bloc2-loads"); });
  await page.reload();
  const info = await page.evaluate(() => {
    const s = SESSIONS.find(x => x.id === "lundi"), st = buildSteps(s);
    const i = st.findIndex(x => x.e.prog === "load" && (x.e.sets || 1) >= 2);
    return { exo: st[i].e.n, idx: i };
  });
  await page.evaluate(i => { openList(SESSIONS.find(s => s.id === "lundi")); startAt(i); }, info.idx);
  await page.fill("#ld-val", "45"); await page.dispatchEvent("#ld-val", "input");
  await page.fill("#rp-val", "5"); await page.dispatchEvent("#rp-val", "input");
  await page.click("#nt-toggle");
  await page.fill("#nt-pain", "1"); await page.dispatchEvent("#nt-pain", "input");
  await page.fill("#nt-com", "Test local"); await page.dispatchEvent("#nt-com", "input");
  await page.waitForTimeout(900);
  await page.reload();
  const back = await page.evaluate(n => DB.loads[n], info.exo);
  check("charge, reps, douleur et commentaire conserves",
    !!(back && back[0].w === 45 && JSON.stringify(back[0].rs) === "[5]" && back[0].p === 1 && back[0].c === "Test local"), back && back[0]);

  console.log("\n[5] Affichage de la reco dans la seance");
  await page.evaluate(d => { DB.check = {}; DB.loads["Split squat bulgare"] = [{ d: d, w: 60, rs: [8, 8, 8, 8] }]; }, ago(3));
  await page.evaluate(() => openList(SESSIONS.find(s => s.id === "lundi")));
  check("fleche de progression dans la liste", (await page.innerHTML("#l-exos")).includes('class="up">↑'));
  const i2 = await page.evaluate(() => steps.findIndex(s => s.e.n === "Split squat bulgare"));
  await page.evaluate(i => startAt(i), i2);
  check("encadre visible et vert", (await page.getAttribute("#recobox", "class")).includes("up"));
  check("texte de la reco", (await page.textContent("#recobox")).includes("64 kg"), await page.textContent("#recobox"));
  await page.screenshot({ path: path.join(OUT, "apercu-reco.png"), fullPage: true });

  console.log("\n[6] Repas dictes");
  await page.evaluate(() => { localStorage.removeItem("bloc2-loads"); });
  await page.reload();
  await page.fill("#ml-m", "150 g de pates crues, 200 g de boeuf hache"); await page.dispatchEvent("#ml-m", "input");
  await page.fill("#ml-r", "shaker de whey apres la seance"); await page.dispatchEvent("#ml-r", "input");
  await page.waitForTimeout(900);
  check("etat : 2 / 3 note", (await page.textContent("#ml-state")).includes("2 / 3"), await page.textContent("#ml-state"));
  await page.reload();
  const ml = await page.evaluate(() => ({ db: DB.meals[todayStr()], champ: document.getElementById("ml-m").value, rep: coachReport() }));
  check("repas conserves apres rechargement", !!(ml.db && /boeuf hache/.test(ml.db.m) && /whey/.test(ml.db.r)), ml.db);
  check("champ re-rempli a la reouverture", /pates crues/.test(ml.champ), ml.champ);
  check("repas repris dans le point coach", /> Midi : 150 g de pates/.test(ml.rep));

  console.log("\n[7] Semaine de decharge");
  const dl = await page.evaluate(d => {
    const find = n => { let r = null; SESSIONS.forEach(s => s.blocks.forEach(b => b.exos.forEach(x => { if (x.n === n) r = x; }))); return r; };
    const e = find("Squat barre");
    DB.check = {}; DB.loads["Squat barre"] = [{ d: d, w: 70, rs: [5, 5, 5, 5] }];
    const avant = advise(e);
    toggleDeload();
    const pendant = advise(e), barre = !document.getElementById("dl-bar").classList.contains("hidden");
    const btn = document.getElementById("dl-btn").textContent;
    toggleDeload();
    return { avant: avant.t, k1: avant.k, pendant: pendant.t, sub: pendant.s, k2: pendant.k, barre, btn,
             apres: advise(e).t, marque: DB.check[weekKey()].dl };
  }, weekAgo(1, 2));
  check("hors decharge, l app propose de monter", dl.k1 === "up" && /72,5 kg/.test(dl.avant), dl.avant);
  check("en decharge, charge a 70 %", dl.k2 === "hold" && /49 kg/.test(dl.pendant), dl.pendant);
  check("en decharge, moitie des series", /2 series au lieu de 4/.test(dl.sub.normalize("NFD").replace(/[̀-ͯ]/g, "")), dl.sub);
  check("bandeau de decharge affiche", dl.barre);
  check("bouton propose d annuler", /Annuler/.test(dl.btn), dl.btn);
  check("annulation : on remonte a nouveau", /72,5 kg/.test(dl.apres) && dl.marque === 0, dl.apres);

  const auto = await page.evaluate(() => {
    const k = weekKey();
    DB.check = {}; DB.check[weekAdd(k, -2)] = { dl: 1 };
    const deux = ensureDeload();
    DB.check = {}; DB.check[weekAdd(k, -5)] = { dl: 1 };
    const cinq = ensureDeload();
    return { deux, cinq, every: DL_EVERY };
  });
  check("2 semaines apres une decharge : semaine normale", auto.deux === false, auto.deux);
  check("5 semaines apres une decharge : decharge automatique", auto.cinq === true, auto.cinq);
  check("rythme de 5 semaines", auto.every === 5, auto.every);

  console.log("\n[8] Repas : revenir a la veille");
  await page.evaluate(() => { localStorage.removeItem("bloc2-loads"); });
  await page.reload();
  await page.fill("#ml-s", "dinner d aujourd hui"); await page.dispatchEvent("#ml-s", "input");
  await page.waitForTimeout(700);
  check("sur aujourd hui, bouton suivant desactive", await page.isDisabled("#ml-next"));
  await page.click("#ml-prev");
  const v = await page.evaluate(() => ({
    titre: document.getElementById("ml-titre").textContent,
    champ: document.getElementById("ml-s").value,
    date: document.getElementById("ml-date").value,
    jour: mlDay, hier: dayShift(todayStr(), -1),
    cadre: document.getElementById("mealbox").classList.contains("passe"),
    suivantOk: !document.getElementById("ml-next").disabled,
  }));
  check("titre passe a hier", /hier/i.test(v.titre), v.titre);
  check("champs vides sur la veille", v.champ === "", v.champ);
  check("date et jour cales sur la veille", v.date === v.hier && v.jour === v.hier, v);
  check("encadre marque comme jour passe", v.cadre);
  check("bouton suivant reactive", v.suivantOk);

  await page.fill("#ml-s", "dinner d hier oublie"); await page.dispatchEvent("#ml-s", "input");
  await page.waitForTimeout(700);
  const deux = await page.evaluate(() => ({ auj: DB.meals[todayStr()], hier: DB.meals[dayShift(todayStr(), -1)] }));
  check("les deux jours sont distincts en base",
    deux.auj.s === "dinner d aujourd hui" && deux.hier.s === "dinner d hier oublie", deux);
  check("la veille est marquee a envoyer", deux.hier.q === 1, deux.hier.q);

  await page.click("#ml-next");
  const retour = await page.evaluate(() => ({ jour: mlDay, auj: todayStr(), champ: document.getElementById("ml-s").value }));
  check("retour sur aujourd hui avec le bon contenu",
    retour.jour === retour.auj && retour.champ === "dinner d aujourd hui", retour);

  await page.evaluate(() => mlGo("2026-11-23"));
  check("saisie d une date quelconque", await page.evaluate(() => mlDay) === "2026-11-23");
  await page.evaluate(() => mlGo("2099-01-01"));
  check("impossible d aller dans le futur", await page.evaluate(() => mlDay === todayStr()));

  console.log("\nErreurs JS console :", errors.length ? errors : "aucune");
  if (errors.length) fails++;
  await browser.close(); srv.close();
  console.log(fails ? "\n" + fails + " ÉCHEC(S)" : "\nTOUT EST VERT");
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); srv.close(); process.exit(2); });
