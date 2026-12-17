const pool=require('../services/database');
const {LoggroParser}=require('../services/parsers/loggroParser');
const importFile=async(req,res)=>{
  const db=await pool.connect();
  try{
    const file=req.file;
    if(!file)return res.status(400).json({error:'Sin archivo Excel'});
    if(file.originalname.startsWith('~$'))
      return res.status(400).json({error:'Temporal ignorado'});
    const clientId=parseInt(req.body.clientId,10)||1;
    const cutoffDate=(req.body.cutoffDate||'').trim();
    const periodYear=parseInt(cutoffDate.slice(0,4)||req.body.periodYear,10)||2025;
    const ok=['empresa','consorcio','terceros'];
    const sourceRole=ok.includes(req.body.sourceRole)?req.body.sourceRole:'empresa';
    const sharePercentage=parseFloat(req.body.sharePercentage)||100;
    const tenantId=1;
    await db.query('BEGIN');
    const ins=await db.query(
      'INSERT INTO imported_files(tenant_id,client_id,file_name,file_type,period_year,cutoff_date,source_role,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
      [tenantId,clientId,file.originalname,'loggro',periodYear,cutoffDate||`${periodYear}-12-31`,sourceRole,'processing']);
    const fileId=ins.rows[0].id;
    const parsed=await new LoggroParser().parse(file.path,{periodYear,cutoffDate,sourceRole,sharePercentage});
    for(const d of parsed.periods)
      await db.query('DELETE FROM accounting_balances WHERE client_id=$1 AND period_date=$2 AND source_role=$3',[clientId,d,sourceRole]);
    const uniq=new Map();
    for(const r of parsed.records)
      if(!r.thirdPartyNit&&!uniq.has(r.accountCode))uniq.set(r.accountCode,r);
    for(const a of uniq.values())
      await db.query(
        'INSERT INTO accounts(tenant_id,client_id,account_code,account_name,account_level,account_type) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(client_id,account_code) DO UPDATE SET account_name=EXCLUDED.account_name,account_level=EXCLUDED.account_level,account_type=EXCLUDED.account_type',
        [tenantId,clientId,a.accountCode,a.accountName,a.accountLevel,a.accountType]);
    let savedBalances=0;
    for(const r of parsed.records){
      await db.query(
        'INSERT INTO accounting_balances(tenant_id,client_id,file_id,account_code,period_date,source_role,opening_balance,debits,credits,net_movement,closing_balance,third_party_nit,third_party_name,document_id,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,1,NOW(),NOW())',
        [tenantId,clientId,fileId,r.accountCode,r.periodDate,r.sourceRole,r.openingBalance,r.debits,r.credits,r.net,r.closingBalance,r.thirdPartyNit,r.thirdPartyName]);
      savedBalances++;
    }
    await db.query("UPDATE imported_files SET status='completed' WHERE id=$1",[fileId]);
    await db.query('COMMIT');
    res.json({success:true,fileId,clientId,periods:parsed.periods,savedAccounts:uniq.size,savedBalances});
  }catch(e){
    await db.query('ROLLBACK');
    console.error('Error importación:',e);
    res.status(500).json({error:e.message});
  }finally{db.release();}
};
module.exports={importFile};
