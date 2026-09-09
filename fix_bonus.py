# -*- coding: utf-8 -*-
import re

with open('frontend/src/pages/Generator.jsx', 'r', encoding='utf-8') as f:
    content = f.read()

# 1. State definitions
content = content.replace(
    "const [bonusDays, setBonusDays] = useState(new Set());",
    "const [bonusDays, setBonusDays] = useState({});"
)
content = content.replace(
    "const [absentDays, setAbsentDays] = useState(new Set());",
    "const [absentDays, setAbsentDays] = useState({});"
)

# 2. Line 500 block (inside generateMockDTR, where dtr is the iterator variable)
old_500 = '''        if (absentDays.has(row.day) && row.status !== 'weekend' && row.status !== 'holiday' && !row.carryover) {
          return { ...row, status: 'absent', arrival: '', departure: '', pmArrival: '', pmDeparture: '' };
        }
        if (bonusDays.has(row.day) && !row.arrival && !row.departure && !row.pmArrival && !row.pmDeparture && row.status !== 'weekend' && row.status !== 'holiday' && !row.carryover) {'''
new_500 = '''        const empAbsent = absentDays[dtr.emp.id] || new Set();
        const empBonus = bonusDays[dtr.emp.id] || new Set();
        if (empAbsent.has(row.day) && row.status !== 'weekend' && row.status !== 'holiday' && !row.carryover) {
          return { ...row, status: 'absent', arrival: '', departure: '', pmArrival: '', pmDeparture: '' };
        }
        if (empBonus.has(row.day) && !row.arrival && !row.departure && !row.pmArrival && !row.pmDeparture && row.status !== 'weekend' && row.status !== 'holiday' && !row.carryover) {'''
content = content.replace(old_500, new_500)

# 3. Line 856 (inside hasAnyAnomaly)
old_856 = '''                const hasAnyAnomaly = liveDTRs[cleanupEmpIdx].rows.some(row => {
                  if (row.status === 'weekend' || row.status === 'holiday' || row.carryover) return false;
                  const isBonus = bonusDays.has(row.day) && !row.arrival && !row.departure && !row.pmArrival && !row.pmDeparture;'''
new_856 = '''                const hasAnyAnomaly = liveDTRs[cleanupEmpIdx].rows.some(row => {
                  if (row.status === 'weekend' || row.status === 'holiday' || row.carryover) return false;
                  const empBonus = bonusDays[liveDTRs[cleanupEmpIdx].emp.id] || new Set();
                  const isBonus = empBonus.has(row.day) && !row.arrival && !row.departure && !row.pmArrival && !row.pmDeparture;'''
content = content.replace(old_856, new_856)

# 4. Line 913 (inside Fix All)
old_913 = '''                      liveDTRs[cleanupEmpIdx].rows.forEach((row, rIdx) => {
                        if (row.status === 'weekend' || row.status === 'holiday' || row.carryover) return;
                        // Skip bonus day preview rows — they're already filled, not anomalous
                        const isBonus = bonusDays.has(row.day) && !row.arrival && !row.departure && !row.pmArrival && !row.pmDeparture;'''
old_913_alt = old_913.replace("—", "-") # fallback just in case
new_913 = '''                      liveDTRs[cleanupEmpIdx].rows.forEach((row, rIdx) => {
                        if (row.status === 'weekend' || row.status === 'holiday' || row.carryover) return;
                        // Skip bonus day preview rows — they're already filled, not anomalous
                        const empBonus = bonusDays[liveDTRs[cleanupEmpIdx].emp.id] || new Set();
                        const isBonus = empBonus.has(row.day) && !row.arrival && !row.departure && !row.pmArrival && !row.pmDeparture;'''
content = content.replace(old_913, new_913).replace(old_913_alt, new_913)

# 5. Line 1182 (inside displayRow rendering)
old_1182 = '''              const isForcedAbsent = absentDays.has(row.day);
              if (isForcedAbsent) {
                displayRow = { ...displayRow, arrival: '', departure: '', pmArrival: '', pmDeparture: '', status: 'absent', isForcedAbsent: true };
              }
              const isBonus = bonusDays.has(row.day) && !row.arrival && !row.departure && !row.pmArrival && !row.pmDeparture && !row.carryover && !isForcedAbsent;'''
new_1182 = '''              const empAbsent = absentDays[emp.id] || new Set();
              const empBonus = bonusDays[emp.id] || new Set();
              const isForcedAbsent = empAbsent.has(row.day);
              if (isForcedAbsent) {
                displayRow = { ...displayRow, arrival: '', departure: '', pmArrival: '', pmDeparture: '', status: 'absent', isForcedAbsent: true };
              }
              const isBonus = empBonus.has(row.day) && !row.arrival && !row.departure && !row.pmArrival && !row.pmDeparture && !row.carryover && !isForcedAbsent;'''
content = content.replace(old_1182, new_1182)

# 6. Line 1518 (inside Edit Duty modal)
old_1518 = '''            <div className="day-grid">
              {getDatesInCutoff(config.year, config.month, config.cutoff).map(d => {
                const day = d.getDate();
                const isWknd = isWeekend(d);
                const isHol = globalHolidays.has(day);
                const isBonus = bonusDays.has(day);
                const isAbsent = absentDays.has(day);

                let status = 'present';
                if (isWknd) status = 'weekend';
                else if (isHol) status = 'absent';
                else if (isAbsent) status = 'absent';
                else if (isBonus) status = 'holiday'; // reuse green/special styling

                return (
                  <div
                    key={day}
                    className={day-btn }
                    style={{ border: isAbsent ? '2px solid #ef4444' : (isBonus ? '2px solid #22c55e' : undefined) }}
                    onClick={() => {
                      if (isWknd || isHol) return;
                      if (dutyMode === 'bonus') {
                        setBonusDays(prev => {
                          const next = new Set(prev);
                          next.has(day) ? next.delete(day) : next.add(day);
                          return next;
                        });
                        if (!bonusDays.has(day)) {
                          setAbsentDays(prev => { const n = new Set(prev); n.delete(day); return n; });
                        }
                      } else {
                        setAbsentDays(prev => {
                          const next = new Set(prev);
                          next.has(day) ? next.delete(day) : next.add(day);
                          return next;
                        });
                        if (!absentDays.has(day)) {
                          setBonusDays(prev => { const n = new Set(prev); n.delete(day); return n; });
                        }
                      }
                    }}'''
new_1518 = '''            <div className="day-grid">
              {(() => {
                const curEmp = liveDTRs[cleanupEmpIdx]?.emp;
                if (!curEmp) return null;
                const empBonus = bonusDays[curEmp.id] || new Set();
                const empAbsent = absentDays[curEmp.id] || new Set();

                return getDatesInCutoff(config.year, config.month, config.cutoff).map(d => {
                  const day = d.getDate();
                  const isWknd = isWeekend(d);
                  const isHol = globalHolidays.has(day);
                  const isBonus = empBonus.has(day);
                  const isAbsent = empAbsent.has(day);

                  let status = 'present';
                  if (isWknd) status = 'weekend';
                  else if (isHol) status = 'absent';
                  else if (isAbsent) status = 'absent';
                  else if (isBonus) status = 'holiday'; // reuse green/special styling

                  return (
                    <div
                      key={day}
                      className={day-btn }
                      style={{ border: isAbsent ? '2px solid #ef4444' : (isBonus ? '2px solid #22c55e' : undefined) }}
                      onClick={() => {
                        if (isWknd || isHol) return;
                        if (dutyMode === 'bonus') {
                          setBonusDays(prev => {
                            const empSet = new Set(prev[curEmp.id] || []);
                            empSet.has(day) ? empSet.delete(day) : empSet.add(day);
                            return { ...prev, [curEmp.id]: empSet };
                          });
                          if (!empBonus.has(day)) {
                            setAbsentDays(prev => {
                              const empSet = new Set(prev[curEmp.id] || []);
                              empSet.delete(day);
                              return { ...prev, [curEmp.id]: empSet };
                            });
                          }
                        } else {
                          setAbsentDays(prev => {
                            const empSet = new Set(prev[curEmp.id] || []);
                            empSet.has(day) ? empSet.delete(day) : empSet.add(day);
                            return { ...prev, [curEmp.id]: empSet };
                          });
                          if (!empAbsent.has(day)) {
                            setBonusDays(prev => {
                              const empSet = new Set(prev[curEmp.id] || []);
                              empSet.delete(day);
                              return { ...prev, [curEmp.id]: empSet };
                            });
                          }
                        }
                      }}'''
content = content.replace(old_1518, new_1518)

# Close the new bracket inside day-grid
old_1560 = '''                  </div>
                );
              })}
            </div>'''
new_1560 = '''                  </div>
                  );
                });
              })()}
            </div>'''
content = content.replace(old_1560, new_1560)

with open('frontend/src/pages/Generator.jsx', 'w', encoding='utf-8') as f:
    f.write(content)
