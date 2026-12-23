// cpu-sampler SECONDS OUT : CPU used by every process each 50 ms, and each core's busy share.
import Darwin
import Foundation
let seconds = Double(CommandLine.arguments[1])!
let out = CommandLine.arguments[2]
var tb = mach_timebase_info_data_t(); mach_timebase_info(&tb)
let scale = Double(tb.numer) / Double(tb.denom) / 1e6
func ms() -> Double { var t = timeval(); gettimeofday(&t, nil); return Double(t.tv_sec) * 1000 + Double(t.tv_usec) / 1000 }
var names: [pid_t: String] = [:]
var last: [pid_t: UInt64] = [:]
func ticks() -> [UInt32] {
  var n: natural_t = 0; var info: processor_info_array_t?; var c: mach_msg_type_number_t = 0
  host_processor_info(mach_host_self(), PROCESSOR_CPU_LOAD_INFO, &n, &info, &c)
  let a = (0..<Int(c)).map { UInt32(bitPattern: info![$0]) }
  vm_deallocate(mach_task_self_, vm_address_t(bitPattern: info), vm_size_t(Int(c) * MemoryLayout<integer_t>.stride))
  return a
}
var lines: [String] = []
var pids = [pid_t](repeating: 0, count: 4096)
let end = ms() + seconds * 1000
var lastTicks = ticks()
var next = ms()
while ms() < end {
  let n = Int(proc_listpids(UInt32(PROC_ALL_PIDS), 0, &pids, Int32(pids.count * 4))) / 4
  let now = ms()
  var row: [String] = []
  for p in pids[0..<n] where p > 0 {
    var i = proc_taskinfo()
    if proc_pidinfo(p, PROC_PIDTASKINFO, 0, &i, Int32(MemoryLayout<proc_taskinfo>.size)) <= 0 { continue }
    let t = i.pti_total_user + i.pti_total_system
    if let l = last[p], t > l { let d = Double(t - l) * scale; if d > 0.5 {
      if names[p] == nil { var b = [CChar](repeating: 0, count: 256); proc_name(p, &b, 256); names[p] = String(cString: b) }
      row.append("\"\(names[p]!)/\(p)\":\(String(format: "%.1f", d))") } }
    last[p] = t
  }
  let tk = ticks(); let d = zip(tk, lastTicks).map { $0 &- $1 }; lastTicks = tk
  lines.append("{\"at\":\(String(format: "%.1f", now)),\"ticks\":\(d),\"ms\":{\(row.joined(separator: ","))}}")
  next += 50; let w = next - ms(); if w > 0 { usleep(UInt32(w * 1000)) } else { next = ms() }
}
try! ("[" + lines.joined(separator: ",\n") + "]").write(toFile: out, atomically: true, encoding: .utf8)
