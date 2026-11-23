// Review-only schema scaffolding. Never run automatically in production or CI.
// Audit every changed field and its visibility before committing regenerated descriptors.
// The checked-in descriptors, not live TypeScript reflection, govern runtime projection.
import ts from 'typescript';
import fs from 'node:fs';
const file='packages/engine-kernel/src/model.ts';
const config=ts.readConfigFile('tsconfig.json',ts.sys.readFile).config;
const parsed=ts.parseJsonConfigFileContent(config,ts.sys,'.');
const program=ts.createProgram([file],parsed.options),checker=program.getTypeChecker();
const source=program.getSourceFile(file);
const schemas={};
const privateFields={
 FactionState:"reactionBudgetQuote roundGambler",
 MatchState:'monitoredDeals monitoredNegotiationRevision monitoredOpening monitoredPenaltyEffects monitoredBreach monitoredFulfillment monitoredSeen monitoredPsi muddyExchange premonitionReplays privateZoneCustody foreignCharacterAction nativeCharacterActions nativeCharacterRotations characterPayments paymentReceipts shadowOfShadowHistory unexpectedDeclaration doomedSearches combatSearchValen omenInevitable roundSneak mobilizationInitiation ongoingSponsorships cultSponsorship mageReadyOffers jupharDraws edgarsConsequences tacticalAttack recoveryRecycle immediateActionBurst uniqueAgendaKeys uniqueAgendaEffects holoPaymentQueue eventReadyQueue vorlonDreamPayment mediaPermissions manifest instances factions conflicts pending influenceLossResponses discardResponses conquestResponses responseQueue responseIndex privateRandom randomState randomLog deckOrder deckObservations crusadeOrder receipts events acknowledged submittedDeckLists decksSubmitted openingsSelected configFrozen preferences nextSerial triggerSerial currentArgs deckBottomsArePrivate fractionProbe costProbe usedUnique everEnteredNames observedMarkedPlays drawHistory drawRoundStart characterSearches characterSearchResume drawRotationResume tensionDiscardResume influenceLossResume discardResponseResume traitBenefitResume verdictTensionResume isaFleetTransfer mandatoryFleetOpposition promotionReactionResume characterReactionResume conquestResponseResume corpsSponsorIncomeResume fleetCopyReturn discardCommandContinuation damageCommandContinuation continuityRuleChoice continuityAnytimeResume guardedDiscardContinuation cardPlayWindow immediateDeclaration deckDeclaration coordinatedAttack freeCharacterEntries attackInterruptions pawnAction pendingDeclarationSource inspectionQueue acolyteUses drawAwards playerVoteEffect babylon4Rebuild lab labInstalled labBooted labViewSeat labNote',
 ConflictState:'monitoredInitiator copyConflictPlan councilSpeciesEntries',
 Commitment:'monitoredCause',
 CardInstance:'directedEventPlan eventDefinitionSnapshot eventApplicationDraft eventApplicationStart eventApplicationActual copiedApplication premonitionStored droneFleetPlan shadowOfShadowSelectedSource leadersWorldHiveAttachments entryPromotionChoice combatSearchPlan responseSelection upgradeMarkPayment tacticalEventChoice recoveryEventChoice participantTacticChoice factionEventChoice resignedTurns entryPolicyChoice eventIrreversibleReason entryEventChoice chrysalisChoice secretKey publicDeclarationKey revealedHandKey storedInstanceIds retainedDeckEntry eventConflictDestination eventConflictOrder inspectionAllocations eventMode inspectionRotationCosts selectedAttackId selectedParticipation promotionFleetChoice sponsorshipFactionDestination sponsorshipHostId sponsorshipHostGeneration sponsorActionEventId quotedInvestment shadowWarSponsorship politicalEventChoice',
 OperationRecord:'applicationPayments feintBefore retrievalHandKey',
 EventPlayRecord:'recycledHandKey',
 AftermathPlayRecord:'opsJson',
};
// Preserve reviewed opaque/private boundaries when regenerating the scaffolding.
const reviewedClassification={MatchState:{tutorial:"boundary",mediaPermissions:"private",vorlonDreamPayment:"private",enhancementDrawQueue:"boundary"},ConflictState:{generatedSource:"boundary"},OperationRecord:{cardReturn:"boundary",monitoredSource:"public",monitoredPenalty:"public"}};
for(const [name,fields] of Object.entries(privateFields))privateFields[name]=new Set(fields.split(' '));
const interfaces=Object.fromEntries(source.statements.filter(ts.isInterfaceDeclaration).map(n=>[n.name.text,n]));
let serial=0;const inProgress=new Map();
function shape(type,depth=0){
 if(depth>45)throw Error('Shape nesting exceeded '+checker.typeToString(type));
 if(type.isUnion()){
  const valid=type.types.filter(t=>!(t.flags&(ts.TypeFlags.Undefined|ts.TypeFlags.Null)));
  if(!valid.length)return 'scalar';
  const options=valid.map(t=>shape(t,depth+1));
  const unique=[...new Map(options.map(o=>[JSON.stringify(o),o])).values()];return unique.length===1?unique[0]:{union:unique};
 }
 if(type.flags&(ts.TypeFlags.StringLike|ts.TypeFlags.NumberLike|ts.TypeFlags.BooleanLike|ts.TypeFlags.Null|ts.TypeFlags.Undefined))return 'scalar';
 if(type.flags&(ts.TypeFlags.Any|ts.TypeFlags.Unknown))return 'boundary';
 if(checker.isArrayType(type)||checker.isTupleType(type)){
  const args=checker.getTypeArguments(type);return {array:args.length===1?shape(args[0],depth+1):{union:args.map(t=>shape(t,depth+1))}};
 }
 if(inProgress.has(type))return {ref:inProgress.get(type)};
 const name=type.symbol?.name;
 const key=name&&interfaces[name]?name:'Record'+(++serial);
 inProgress.set(type,key);schemas[key]={};
 const fields={},omitted=[];
 for(const prop of checker.getPropertiesOfType(type)){
  if(privateFields[name]?.has(prop.name)){omitted.push(prop.name);continue;}
  if(prop.name==='drawn' || prop.name==='returnSecretKey'){omitted.push(prop.name);continue;}
  if(['key','drawn'].includes(prop.name) && ['Record','__type'].includes(name??'') && checker.getPropertiesOfType(type).some(p=>p.name==='generation') && checker.getPropertiesOfType(type).some(p=>p.name==='id')){omitted.push(prop.name);continue;}
  const ptype=checker.getTypeOfSymbolAtLocation(prop,prop.valueDeclaration??source);
  fields[prop.name]=shape(ptype,depth+1);
  if(reviewedClassification[name]?.[prop.name] && reviewedClassification[name][prop.name]!=="public")fields[prop.name]="boundary";
 }
 const index=checker.getIndexTypeOfType(type,ts.IndexKind.String);
 schemas[key]=index?{map:shape(index,depth+1)}:{fields,...(omitted.length?{omitted}: {})};
 return {ref:key};
}
const roots={};
for(const name of ['MatchState','CardInstance','FactionState','ConflictState','OperationRecord','EventPlayRecord','AftermathPlayRecord'])roots[name]=shape(checker.getTypeAtLocation(interfaces[name]));
const behaviorSource=program.getSourceFile('packages/card-behaviors/src/index.ts');
const effect=behaviorSource.statements.find(n=>ts.isTypeAliasDeclaration(n)&&n.name.text==='EffectOp');
roots.EffectOp=shape(checker.getTypeAtLocation(effect));
const classes={};
for(const name of Object.keys(roots).filter(name=>interfaces[name]))classes[name]=Object.fromEntries(interfaces[name].members.filter(ts.isPropertySignature).map(p=>[p.name.getText(source),reviewedClassification[name]?.[p.name.getText(source)]??(privateFields[name]?.has(p.name.getText(source))?'boundary':'public')]));
fs.writeFileSync('packages/engine-kernel/src/public-state-shapes.json',JSON.stringify({roots,schemas,classification:classes},null,2)+'\n');
console.log('Reviewed shape scaffolding generated:',Object.keys(schemas).length);
