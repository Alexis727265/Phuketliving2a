import {areaPattern, canonicalArea, isCatalogueArea} from '../areas.mjs';

export function decode(row) {
  if (!row) return null;
  const result = {...row};
  for (const key of ['features','image_paths','details']) if (key in result) result[key] = JSON.parse(result[key]);
  for (const key of ['featured','is_read']) if (key in result) result[key] = Boolean(result[key]);
  return result;
}
// Older entries sometimes count the bed in an open studio as one bedroom.
// Use one public layout for filtering, cards, detail pages and structured data.
// Keep the saved editor value, and leave ambiguous titles alone.
const bedroomCount = `(CASE WHEN bedrooms=1 AND property_type IN ('Condo','Apartment')
  AND (lower(title) LIKE '%studio for rent%' OR lower(title) LIKE '%studio condo%'
    OR lower(title) LIKE '%studio apartment%' OR lower(title) LIKE '%studio for sale%')
  AND instr(lower(description),'studio')>0
  AND instr(lower(title),'bedroom')=0 AND instr(lower(description),'bedroom')=0
  THEN 0 ELSE bedrooms END)`;
export const publicColumns = '*, '+bedroomCount+' AS layout_bedrooms';

// Only fields intentionally shown on listing pages may leave the admin API.
// An internal note or new contact field must never leak via the JSON bootstrap.
const publicFields = ['id','title','offer','property_type','location','price','price_period',
  'bedrooms','bathrooms','size_sqm','features','description','image_paths','status','created_at',
  'featured','updated_at','video_path'];
const publicDetails = ['land_sqm','max_guests','minimum_duration','available_from',
  'availability_confirmed_on','availability_notes','deposit_terms','electricity_terms','water_terms',
  'pet_policy','other_terms','nearby_verified','map_url','furnishing','rental_term','available_now','photo_alt'];
const pick = (value,fields) => Object.fromEntries(fields.filter(key=>Object.hasOwn(value,key)).map(key=>[key,value[key]]));
export function publicListing(row) {
  const listing=decode(row);
  if (!listing) return null;
  const data=pick(listing,publicFields);
  if (listing.layout_bedrooms != null) data.bedrooms=listing.layout_bedrooms;
  if(listing.details) data.details=pick(listing.details,publicDetails);
  return data;
}
export function encode(value) {
  if (typeof value === 'boolean') return Number(value);
  return value !== null && typeof value === 'object' ? JSON.stringify(value) : value;
}
export function insert(db,table,record) {
  const keys = Object.keys(record);
  return db.prepare('INSERT INTO '+table+' ('+keys.join(',')+') VALUES ('+keys.map(()=>'?').join(',')+')').bind(...Object.values(record).map(encode));
}
export const rows = async statement => (await statement.all()).results.map(decode);
export async function property(db,id,admin=false) {
  const fields = admin ? '*' : publicColumns;
  const where = admin ? 'id=?' : "id=? AND status='published'";
  const row = await db.prepare(`SELECT ${fields} FROM pl2_properties WHERE ${where}`).bind(id).first();
  return admin ? decode(row) : publicListing(row);
}

export async function search(db,p) {
  const clauses = ["status='published'"], args = [];
  const add = (condition,...bound) => {clauses.push(condition);args.push(...bound);};
  for (const [name,col] of [['offer','offer'],['period','price_period']]) if (p[name]) add(col+'=?',String(p[name]));
  if (p.type === 'Condo or Apartment') add("property_type IN ('Condo','Apartment')");
  else if (p.type) add('property_type=?',String(p.type));
  if (p.beds === '0' || p.beds === 0) add("property_type NOT IN ('Land','Commercial')");
  if (p.min || p.max || ['price-asc','price-desc'].includes(p.sort)) add('price>=100');
  for (const [name,col] of [['min','price'],['max','price'],['beds',bedroomCount],['baths','bathrooms'],['size','size_sqm'],['land',"json_extract(details,'$.land_sqm')"],['guests',"json_extract(details,'$.max_guests')"]]) {
    if (p[name] === undefined || p[name] === null || p[name] === '' || !Number.isFinite(Number(p[name]))) continue;
    add(col+(name==='max'?'<=?':name==='beds'&&Number(p.beds)===0?'=?':'>=?'),Number(p[name]));
  }
  if (p.term) {
    const termColumn = "json_extract(details,'$.rental_term')";
    if (p.term === 'short' || p.term === 'long') {
      // Some rentals advertise both durations in their title. Don't infer
      // short stays from "flexible" alone or override a specific duration.
      const title = "replace(replace(replace(replace(replace(lower(title),' ',''),'-',''),'–',''),'—',''),'&','and')";
      const dual = `(instr(${title},'shortandlongterm') OR instr(${title},'shorttermandlongterm'))`;
      add(`offer='rent' AND (${termColumn}=? OR (coalesce(${termColumn},'') IN ('','flexible') AND ${dual}))`,p.term);
    } else add(termColumn+'=?',String(p.term));
  }
  if (p.now) add("json_extract(details,'$.available_now')=1 AND json_extract(details,'$.availability_confirmed_on')>=?",new Date(Date.now()-30*86400000).toISOString().slice(0,10));
  for (const feature of (Array.isArray(p.features)?p.features:[]).slice(0,30)) add('EXISTS (SELECT 1 FROM json_each(features) WHERE value=?)',String(feature));
  if (Array.isArray(p.ids)) add('id IN (SELECT value FROM json_each(?))',JSON.stringify(p.ids));
  const term=String(p.q||'').trim().slice(0,100);
  const queryArea=canonicalArea(term);
  const areaQuery=isCatalogueArea(queryArea);
  const areas=Array.isArray(p.areas) ? p.areas.slice(0,150).map(a=>canonicalArea(String(a))) : [];
  // Use the same neighborhood aliases in the search box and map filters.
  const locations = (areas.length || areaQuery)
    ? (await db.prepare("SELECT DISTINCT location FROM pl2_properties WHERE status='published'").all()).results
    : [];
  const matchingLocations = names=>{
    const source=areaPattern(names).replaceAll('[[:space:][:punct:]]*','[^\\p{L}\\p{N}]*').replaceAll('[^[:alnum:]]','[^\\p{L}\\p{N}]');
    const re=source?new RegExp(source,'iu'):null;
    const exact=new Set(names.filter(a=>!isCatalogueArea(a)));
    return JSON.stringify(locations.map(x=>x.location).filter(a=>exact.has(a)||re?.test(a)));
  };
  const inLocations='location IN (SELECT value FROM json_each(?))';
  if (areas.length) add(inLocations,matchingLocations(areas));
  if (term) {
    const textMatch='instr(lower(title),lower(?)) OR instr(lower(location),lower(?)) OR instr(lower(description),lower(?)) OR id=? COLLATE NOCASE';
    add('('+textMatch+(areaQuery?' OR '+inLocations:'')+')',term,term,term,term,...(areaQuery?[matchingLocations([queryArea])]:[]));
  }
  const where=' FROM pl2_properties WHERE '+clauses.join(' AND ');
  const order=({'price-asc':'price ASC','price-desc':'price DESC'})[p.sort]||'created_at DESC';
  const limit=Math.max(1,Math.min(100,Number.parseInt(p.limit)||12)), page=Math.max(1,Math.min(100000,Number.parseInt(p.page)||1));
  const [count,list]=await db.batch([db.prepare('SELECT count(*) AS n'+where).bind(...args),db.prepare('SELECT '+publicColumns+where+' ORDER BY '+order+',id ASC LIMIT ? OFFSET ?').bind(...args,limit,(page-1)*limit)]);
  return {count:count.results[0].n,rows:list.results.map(publicListing)};
}
