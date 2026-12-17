const fs=require('fs'),pool=require('../services/database');
const {buildFinancialStatements}=require('../services/niifEngine');
const PDFGenerator=require('../services/pdfGenerator');
const ExcelGenerator=require('../services/excelGenerator');
const send=(r,p,n)=>r.download(p,n,()=>fs.unlink(p,()=>{}));
async function compute(cid,per){
  const cR=await pool.query('SELECT * FROM clients WHERE id=$1',[cid]);
  if(!cR.rows.length)throw new Error('Cliente no encontrado');
  const dR=await pool.query("SELECT DISTINCT TO_CHAR(period_date,'YYYY-MM-DD') d FROM accounting_balances WHERE client_id=$1 ORDER BY d DESC",[cid]);
  const ds=dR.rows.map(r=>r.d),rq=String(per||'');
  const dC=ds.find(d=>d===rq)||ds.find(d=>d.startsWith(rq.slice(0,4)))||ds[0]||((rq.slice(0,4)||'2025')+'-12-31');
  const dP=ds.find(d=>d<dC)||((+dC.slice(0,4)-1)+'-12-31');
  const qb=d=>pool.query('SELECT account_code,source_role,closing_balance,third_party_nit,third_party_name FROM accounting_balances WHERE client_id=$1 AND period_date=$2',[cid,d]);
  const qa=d=>pool.query('SELECT account_code,amount FROM accounting_adjustments WHERE client_id=$1 AND period_date=$2',[cid,d]);
  const qc=d=>pool.query('SELECT account_code,cp_amount FROM client_cp_splits WHERE client_id=$1 AND period_date=$2',[cid,d]);
  const [rC,rP,ov,aC,aP,cpC,cpP]=await Promise.all([
    qb(dC),qb(dP),
    pool.query('SELECT account_code,niif_group,note_number FROM client_account_overrides WHERE client_id=$1',[cid]),
    qa(dC),qa(dP),qc(dC),qc(dP)
  ]);
  return buildFinancialStatements({
    client:cR.rows[0],rowsCurrent:rC.rows,rowsPrev:rP.rows,
    yearCurrent:+dC.slice(0,4),yearPrev:+dP.slice(0,4),cutoffCurr:dC,cutoffPrev:dP,
    overrides:ov.rows,adjCurr:aC.rows,adjPrev:aP.rows,cpSplitsCurr:cpC.rows,cpSplitsPrev:cpP.rows
  });
}
const generateReport=async(req,res)=>{try{
  const cid=+(req.body.clientId||req.body.tenantId||1);
  const p=req.body.cutoffDate||req.body.period||req.body.year||2025;
  const st=await compute(cid,p);
  res.json({success:true,client:st.client,yearCurrent:st.yearCurrent,yearPrev:st.yearPrev,cutoffCurr:st.cutoffCurr,cutoffPrev:st.cutoffPrev,upaCurr:st.upaCurr,upaPrev:st.upaPrev,esf:st.esf,eri:st.eri,efc:st.efc,ecp:st.ecp,indicators:st.indicators});
}catch(e){res.status(500).json({error:e.message});}};
const M={balance:'generateBalanceSheet',esf:'generateBalanceSheet',income:'generateIncomeStatement',eri:'generateIncomeStatement',cashflow:'generateCashFlow',efc:'generateCashFlow',efe:'generateCashFlow',equity:'generateEquityStatement',ecp:'generateEquityStatement',indicators:'generateIndicators',indicadores:'generateIndicators',notes:'generateNotes',notas:'generateNotes',certification:'generateCertification',certificacion:'generateCertification',audit:'generateAuditReport',dictamen:'generateAuditReport',management:'generateManagementReport',gestion:'generateManagementReport'};
const generatePDF=async(req,res)=>{try{
  const cid=+(req.body.clientId||req.body.tenantId||1);
  const p=req.body.cutoffDate||req.body.period||req.body.year||2025;
  const t=String(req.body.reportType||'esf').toLowerCase();
  if(!M[t])return res.status(400).json({error:`Tipo inválido: ${t}`});
  const st=await compute(cid,p),sf=(st.client.name||'C').replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,25);
  const out=`/tmp/${t}-${sf}-${Date.now()}.pdf`;
  await new PDFGenerator()[M[t]](st,out);send(res,out,`${t.toUpperCase()}_${sf}_${st.cutoffCurr}.pdf`);
}catch(e){res.status(500).json({error:e.message});}};
const generateExcel=async(req,res)=>{try{
  const cid=+(req.body.clientId||1),p=req.body.cutoffDate||req.body.period||req.body.year||2025;
  const st=await compute(cid,p),sf=(st.client.name||'C').replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,25);
  const out=`/tmp/NIIF_${sf}_${Date.now()}.xlsx`;
  await new ExcelGenerator().generateConsolidatedWorkbook(st,out);send(res,out,`NIIF_${sf}_${st.cutoffCurr}.xlsx`);
}catch(e){res.status(500).json({error:e.message});}};
const hasData=async(req,res)=>{try{
  const r=await pool.query('SELECT COUNT(*) t FROM accounting_balances WHERE client_id=$1 AND period_date=$2',[req.params.clientId,req.params.period]);
  res.json({hasData:+r.rows[0].t>0});
}catch(e){res.status(500).json({error:e.message});}};
const getYears=async(req,res)=>{try{
  const r=await pool.query("SELECT DISTINCT TO_CHAR(period_date,'YYYY-MM-DD') d FROM accounting_balances WHERE client_id=$1 ORDER BY d DESC",[req.params.clientId]);
  const periods=r.rows.map(x=>x.d),years=[...new Set(periods.map(d=>+d.slice(0,4)))];
  res.json({years:years.length?years:[2025,2024],periods});
}catch(e){res.status(500).json({error:e.message});}};
module.exports={generateReport,generatePDF,generateExcel,hasData,getYears};
