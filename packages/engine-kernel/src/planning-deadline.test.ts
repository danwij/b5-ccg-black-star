import {describe,it,expect,vi} from "vitest";
import {withPlanningDeadline,checkPlanningDeadline,PlanningDeadlineExceeded} from "./planning-deadline";
import {cloneMatchData} from "./clone-match-data";

describe("synchronous planning deadline scopes",()=>{
  it("rejects partial results even when a native preview catches cancellation",()=>{
    const clock=vi.spyOn(performance,"now").mockReturnValue(0);
    try{
      expect(()=>withPlanningDeadline(10,()=>{
        clock.mockReturnValue(11);
        try{checkPlanningDeadline(true);}catch{/* Native previews may decline unsupported work. */}
        return {partial:true};
      })).toThrow(PlanningDeadlineExceeded);
      expect(()=>checkPlanningDeadline(true)).not.toThrow();
    }finally{clock.mockRestore();}
  });
  it("inherits the earlier nested deadline and clears cancelled scopes",()=>{
    const clock=vi.spyOn(performance,"now").mockReturnValue(0);
    try{
      expect(()=>withPlanningDeadline(100,()=>{
        try{withPlanningDeadline(10,()=>{clock.mockReturnValue(11);checkPlanningDeadline(true);});}catch{}
      })).toThrow(PlanningDeadlineExceeded);
      expect(withPlanningDeadline(20,()=>"another decision")).toBe("another decision");
    }finally{clock.mockRestore();}
  });
  it("interrupts a large clone and leaves ordinary cloning unaffected",()=>{
    const graph={cards:Array.from({length:500},(_,id)=>({id,marks:{destiny:id}}))};
    const clock=vi.spyOn(performance,"now").mockReturnValueOnce(0).mockReturnValue(11);
    try{expect(()=>withPlanningDeadline(10,()=>cloneMatchData(graph))).toThrow(PlanningDeadlineExceeded);}
    finally{clock.mockRestore();}
    expect(cloneMatchData(graph)).toEqual(graph);
  });
});
