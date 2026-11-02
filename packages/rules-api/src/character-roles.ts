/** Semantic aliases of printed character titles. These never designate a faction leader. */
export function normalizedCharacterRoles(type:string,race:string|null,traits:readonly string[]):string[]{
 if(type!=="character")return [];
 const titles=traits.flatMap(trait=>trait.split(/[.,;]/).map(part=>part.trim())),roles:string[]=[];
 if(race==="Non-Aligned" && titles.some(title=>/^.+\s+Ambassador$/i.test(title)))roles.push("Species Ambassador");
 if(titles.some(title=>/^(?:.+\s+)?Ambassador['’]s Assistant$/i.test(title)))roles.push("Ambassador's Assistant");
 return roles;
}
