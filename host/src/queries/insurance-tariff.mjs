import { QueryAuthorizationError } from '../security/query-authorization.mjs';
import { hasInsurerResourceScope } from '../security/resource-scope.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function invalid(code){throw new QueryAuthorizationError(code,400);}
function cursorEncode(row){
  return Buffer.from(JSON.stringify({
    versionOrder:row.version_order,
    serviceCode:row.service_code??'',
    tariffLineId:row.tariff_line_id??'',
  }),'utf8').toString('base64url');
}
function cursorDecode(value){
  if(value===null)return null;
  try{
    const json=Buffer.from(value,'base64url').toString('utf8');
    const v=JSON.parse(json);
    if(Buffer.from(json,'utf8').toString('base64url')!==value||!v||typeof v!=='object'||Array.isArray(v)
      ||Object.keys(v).sort().join(',')!=='serviceCode,tariffLineId,versionOrder'
      ||!Number.isSafeInteger(v.versionOrder)||v.versionOrder<1
      ||typeof v.serviceCode!=='string'||v.serviceCode.length>80
      ||typeof v.tariffLineId!=='string'||(v.tariffLineId!==''&&!UUID.test(v.tariffLineId)))throw new Error();
    return v;
  }catch{invalid('INVALID_INSURANCE_TARIFF_CURSOR');}
}
function normalizeCriteria(criteria){
  if(!criteria||typeof criteria!=='object'||Array.isArray(criteria)||Object.getPrototypeOf(criteria)!==Object.prototype
    ||Object.keys(criteria).some(k=>!['insurerId','contractId','status'].includes(k)))invalid('INVALID_INSURANCE_TARIFF_QUERY');
  const insurerId=criteria.insurerId;
  if(typeof insurerId!=='string'||!UUID.test(insurerId))invalid('INVALID_INSURER_ID');
  const contractId=criteria.contractId??null;
  if(contractId!==null&&(typeof contractId!=='string'||!UUID.test(contractId)))invalid('INVALID_CONTRACT_ID');
  const status=criteria.status??null;
  if(status!==null&&!['draft','active','inactive'].includes(status))invalid('INVALID_TARIFF_VERSION_STATUS');
  return {insurerId,contractId,status};
}
export function registerInsuranceTariffQuery(registry){
  const id='insurance.tariff.view';
  if(!(registry instanceof Map)||registry.has(id))throw new TypeError('Insurance tariff query registry collision.');
  registry.set(id,Object.freeze({
    permissionId:id,resource:'insurance_catalog',maxExecutionMs:6000,
    assertScope:async({client,actor,criteria})=>{
      const f=normalizeCriteria(criteria);
      return hasInsurerResourceScope(client,actor,f.insurerId);
    },
    query:async({client,actor,criteria,page})=>{
      const f=normalizeCriteria(criteria),cursor=cursorDecode(page.cursor);
      const result=await client.query(
        'SELECT i.id::text AS insurer_id,i.name AS insurer_name,c.id::text AS contract_id,'+
        'c.contract_number,v.id::text AS tariff_version_id,v.version_label,v.version_order,v.status AS version_status,'+
        'v.effective_from_jalali::text AS effective_from_jalali,v.effective_to_jalali::text AS effective_to_jalali,'+
        'l.id::text AS tariff_line_id,l.tariff_type,l.service_code,l.service_name,'+
        'l.free_price_rial::text AS free_price_rial,l.contract_price_rial::text AS contract_price_rial,'+
        'l.insurer_share_rial::text AS insurer_share_rial,l.insurer_share_percent::text AS insurer_share_percent,'+
        'l.patient_share_rial::text AS patient_share_rial,l.patient_share_percent::text AS patient_share_percent,'+
        'l.line_metadata '+
        'FROM dr.tariff_versions v JOIN dr.insurers i ON i.id=v.insurer_id '+
        'LEFT JOIN dr.insurance_contracts c ON c.id=v.contract_id '+
        'LEFT JOIN dr.tariff_lines l ON l.tariff_version_id=v.id '+
        'WHERE v.insurer_id=$1::uuid AND ($2::uuid IS NULL OR v.contract_id=$2::uuid) '+
        'AND ($3::text IS NULL OR v.status=$3) '+
        'AND ($4::boolean OR EXISTS (SELECT 1 FROM dr.user_insurer_scope_grants s WHERE s.user_id=$5::uuid AND s.insurer_id=v.insurer_id)) '+
        'AND ($6::integer IS NULL OR v.version_order<$6 OR (v.version_order=$6 AND COALESCE(l.service_code,\'\')>$7) '+
        'OR (v.version_order=$6 AND COALESCE(l.service_code,\'\')=$7 AND COALESCE(l.id::text,\'\')>$8)) '+
        'ORDER BY v.version_order DESC,COALESCE(l.service_code,\'\') ASC,COALESCE(l.id::text,\'\') ASC LIMIT $9',
        [f.insurerId,f.contractId,f.status,actor?.isManager===true,actor?.userId??null,
          cursor?.versionOrder??null,cursor?.serviceCode??null,cursor?.tariffLineId??null,page.limit+1],
      );
      const visible=result.rows.slice(0,page.limit);
      return {
        items:visible.map(r=>({
          insurerId:r.insurer_id,insurerName:r.insurer_name,contractId:r.contract_id,contractNumber:r.contract_number,
          tariffVersion:{tariffVersionId:r.tariff_version_id,label:r.version_label,order:r.version_order,
            status:r.version_status,effectiveFromJalali:r.effective_from_jalali,effectiveToJalali:r.effective_to_jalali},
          tariffLine:r.tariff_line_id?{
            tariffLineId:r.tariff_line_id,tariffType:r.tariff_type,serviceCode:r.service_code,
            serviceName:r.service_name,freePriceRial:r.free_price_rial,contractPriceRial:r.contract_price_rial,
            insurerShareRial:r.insurer_share_rial,insurerSharePercent:r.insurer_share_percent,
            patientShareRial:r.patient_share_rial,patientSharePercent:r.patient_share_percent,
            metadata:r.line_metadata,
          }:null,
        })),
        nextCursor:result.rows.length>page.limit&&visible.length?cursorEncode(visible[visible.length-1]):null,
      };
    },
  }));
  return registry;
}
