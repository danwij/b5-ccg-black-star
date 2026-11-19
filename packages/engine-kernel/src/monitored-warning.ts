import type {MonitoredAction,MonitoredActionAssessment,MonitoredClock,MonitoredEntryRef} from "@b5/rules-api";
export class MonitoredCommandWarning extends Error {
  constructor(readonly action:MonitoredAction,readonly assessment:Extract<MonitoredActionAssessment,{kind:"requires-confirmation"}>,readonly at:MonitoredClock,readonly entries:MonitoredEntryRef[]) {
    super(assessment.warning);
  }
}

type WithoutIntent<T> = T extends {intentId:string}?Omit<T,"intentId">:never;
export type MonitoredNativeAction = WithoutIntent<MonitoredAction>;
