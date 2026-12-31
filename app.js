// 2026-11-18 중복 클릭 무해 처리: 출석 시작·종료/답안 제출 서버 재확인 + 저장 잠금
// 2026-11-17 통합 최종본: 시험 추가/권한 수정 + QR 학기 연동 + 과제 자동 인정 + 4과목 제출 확인
// 2026-11-17 4과목 답안 제출/완료 서버저장검증 UI
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
// 같은 요청이 진행 중이면 같은 버튼/다른 탭 재클릭에도 중복 요청하지 않는다.
const activeWriteOperations=new Set();
// 출석 관리 버튼이 새 상태로 바뀌어도 빠른 두 번째 클릭이 반대 동작이 되지 않도록 한다.
const recentGateActions=new Map();
const C=window.APP_CONFIG||{};
const COURSES={
  chinese1:{label:'소형1',defaultName:'중국어1',type:'chinese',prefix:'c1',slot:'small1'},
  chinese2:{label:'소형2',defaultName:'한자와 중국어',type:'chinese',prefix:'c2',slot:'small2'},
  large1:{label:'대형1',defaultName:'대형1',type:'large',slot:'large1'},
  large2:{label:'대형2',defaultName:'대형2',type:'large',slot:'large2'}
};
let sb=null, selectedStudentCourse='chinese1', student=null, studentToken=null;
let studentQrContext=null, studentQrCode=null, invalidStudentQr=false;
const teacherEntryUrlPromises=new Map();
let semesters=[], teacherSemesterId=null, teacherCourse='chinese1', currentTeacherTab='semester';
let courseNames={chinese1:'중국어1',chinese2:'한자와 중국어',large1:'대형1',large2:'대형2'};
let courseWeek1Dates={chinese1:'',chinese2:'',large1:'',large2:''}, homeworkQrTimer=null, draftTimer=null, largeExamAccessCode='';
const configured=C.SUPABASE_URL&&!String(C.SUPABASE_URL).startsWith('PASTE_')&&C.SUPABASE_PUBLISHABLE_KEY&&!String(C.SUPABASE_PUBLISHABLE_KEY).startsWith('PASTE_');
if(configured) sb=supabase.createClient(C.SUPABASE_URL,C.SUPABASE_PUBLISHABLE_KEY); else $('#setupNotice').classList.remove('hidden');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=(n,d=2)=>{const x=Number(n??0);return Number.isFinite(x)?x.toFixed(d):Number(0).toFixed(d)};
const fmtDT=v=>{if(!v)return '-';try{return new Date(v).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false})}catch{return String(v)}};
const course=key=>COURSES[key]||COURSES.chinese1;
const isChinese=key=>course(key).type==='chinese';
const cPrefix=key=>course(key).prefix;
const quizLabel=key=>key==='chinese2'?'쪽지시험':'듣기평가';
const courseNameFor=(key,name)=>key==='chinese2'&&(!name||name==='중국어2')?'한자와 중국어':name||course(key).defaultName;
const selectedSemester=()=>semesters.find(x=>Number(x.id)===Number(teacherSemesterId))||semesters[0];
const weekOpts=(selected=1)=>Array.from({length:15},(_,i)=>`<option value="${i+1}" ${i+1===Number(selected)?'selected':''}>${i+1}주차</option>`).join('');
function msg(el,t,ok=false){if(!el)return;el.textContent=t;el.className=ok?'ok':'bad'}
function clearMsg(el){if(el){el.textContent='';el.className='muted'}}
function setMode(m){if(m!=='t')closeGradeOriginalAnswer();if(m==='t')stopLive(true);$('#studentSection').classList.toggle('hidden',m!=='s');$('#teacherSection').classList.toggle('hidden',m!=='t');$('#studentMode').classList.toggle('active',m==='s');$('#teacherMode').classList.toggle('active',m==='t');if(m==='t')tryRestoreTeacher();else if(student&&studentToken&&!liveTimer)startLive()}
$('#studentMode').onclick=()=>setMode('s');$('#teacherMode').onclick=()=>setMode('t');
function baseUrl(){return new URL(location.origin+location.pathname)}
const STUDENT_SITE_URL='https://kaixin-sky.github.io/chinese1-class/';
function examLaptopGuide(needsCode=false){if(student?.course==='large1'||student?.course==='large2')return '';return `<div class="notice" style="margin-bottom:12px"><b>노트북 접속 방법</b><br>① Chrome 또는 Edge 실행 → ② <a href="${STUDENT_SITE_URL}" target="_blank" rel="noopener">${STUDENT_SITE_URL}</a> 접속 → ③ 학생 선택 → ④ 교수자 QR 접속 정보 확인 → ⑤ 학번+이름 로그인 → ⑥ 기말고사 메뉴 진입${needsCode?' → ⑦ 교수님이 알려주는 시험 접속코드 입력':''}</div>`}
function courseLabel(key){return courseNames[key]||course(key).defaultName||course(key).label}
function courseDisplayText(key){const slot=course(key).label,actual=courseLabel(key);return actual&&actual!==slot?`${slot} · ${actual}`:slot}
function setStudentCourse(key){if(!COURSES[key])return;selectedStudentCourse=key;$$('#studentCoursePick button').forEach(b=>b.classList.toggle('active',b.dataset.course===key));$('#loginMsg').textContent=`${courseDisplayText(key)} 학생 로그인`;}
$$('#studentCoursePick button').forEach(b=>b.onclick=()=>setStudentCourse(b.dataset.course));

async function loadPublicInfo(){
  if(!sb)return;
  const [semr,smr,lgr]=await Promise.all([
    sb.rpc('c1_get_active_semester'),
    sb.rpc('sm_get_active_course_names'),
    sb.rpc('lg_get_active_course_names')
  ]);
  const sem=semr.data,sm=smr.data,lg=lgr.data;
  courseNames.chinese1=sm?.ok?(sm.small1||'중국어1'):'중국어1';
  courseNames.chinese2=courseNameFor('chinese2',sm?.ok?sm.small2:null);
  courseNames.large1=lg?.ok?(lg.large1||'대형1'):'대형1';
  courseNames.large2=lg?.ok?(lg.large2||'대형2'):'대형2';
  $$('#studentCoursePick button').forEach(b=>{b.textContent=courseDisplayText(b.dataset.course)});
  $('#publicSemesterLabel').textContent=sem?.ok?`${sem.name} · 4과목 통합관리`:'활성 학기가 없습니다.';
}


// 4과목 학생 화면 자동 갱신: 서버 푸시 + 연결 복구 + 활성 화면 재확인. 답안/성적 데이터는 수정하지 않음.
let liveChannel=null,liveTimer=null,liveBusy=false,liveQueued=false,liveLast=0,liveRetryTimer=null,liveSocketReady=false;
let liveAttendanceRefresh=null,liveQuizSignature=null,liveFinalSignature=null;
let liveGeneration=0,liveRemoving=null,liveReconnectAt=0;
function liveCourseKey(key){return key==='small1'?'chinese1':key==='small2'?'chinese2':key}
function liveTopic(sem,key){return 'class-live:v1:'+Number(sem)+':'+String(liveCourseKey(key))}
function liveTab(){return $('#stabs button.active')?.dataset.tab||'attendance'}
function liveReady(){return !!sb&&!!student&&!!studentToken&&!document.hidden&&
  navigator.onLine!==false&&!$('#studentSection')?.classList.contains('hidden')&&
  !$('#studentApp')?.classList.contains('hidden')}
function liveSignature(kind,data){
  if(kind==='quiz')return JSON.stringify((data||[]).map(q=>[
    q.id,q.round,q.total,!!q.submitted,!!q.closed,!!q.manual_grade,q.score,q.submitted_at]));
  const x=data||{};
  return JSON.stringify([!!x.open,!!x.closed,!!x.submitted,x.submitted_at,
    !!x.results_published,x.final_score,!!x.needs_code,x.total]);
}
function liveNotice(paneId){
  const pane=$(paneId);if(!pane)return;
  let n=pane.querySelector('[data-live-notice]');
  if(!n){n=document.createElement('div');n.setAttribute('data-live-notice','');
    n.className='notice';n.style.marginBottom='10px';pane.prepend(n)}
  n.textContent='교수자가 시험 상태를 변경했습니다. 작성 중인 답안을 지우지 않도록 화면을 유지합니다.';
}
function liveMarkClosed(button){
  if(!button||button.textContent==='완료'||button.textContent==='제출 중…')return;
  button.disabled=true;button.textContent='제출 마감';
  button.style.background='#dc2626';button.style.borderColor='#dc2626';button.style.color='#fff';
}
async function refreshLive(){
  if(!liveReady())return;
  if(liveBusy){liveQueued=true;return}
  const tab=liveTab();
  if(!['attendance','quiz','final','homework','scores'].includes(tab)||['quiz','homework'].includes(tab)&&!isChinese(student.course)||tab==='scores'&&isChinese(student.course))return;
  const cooldown=Date.now()-liveLast;
  if(cooldown<850){
    if(!liveRetryTimer)liveRetryTimer=setTimeout(()=>{liveRetryTimer=null;refreshLive()},900-cooldown);
    return;
  }
  liveLast=Date.now();liveBusy=true;
  const token=studentToken,key=student.course,sem=student.semester_id;
  const valid=()=>liveReady()&&studentToken===token&&student?.course===key&&
    Number(student?.semester_id)===Number(sem)&&liveTab()===tab;
  try{
    if(tab==='attendance'){
      if(liveAttendanceRefresh)await liveAttendanceRefresh();
    }else if(tab==='homework'){
      await renderMyRoundHomework();
    }else if(tab==='scores'){
      await renderStudentScores();
    }else if(tab==='quiz'){
      const {data,error}=await sb.rpc(cPrefix(key)+'_list_open_quizzes',{p_token:token});
      if(!error&&valid()&&liveSignature('quiz',data)!==liveQuizSignature){
        const editing=$('#quizPane [data-submit-exam]');
        if(editing){
          // 현재 답안지를 다시 생성하지 않는다. 마감은 기존 버튼에만 반영.
          for(const btn of $$('#quizPane [data-submit-exam]')){
            const qid=Number(btn.closest('[id^="qarea"]')?.id.replace('qarea',''));
            if(!Number.isFinite(qid))continue;
            const active=(data||[]).find(q=>Number(q.id)===qid&&!q.closed&&!q.submitted);
            if(!active)liveMarkClosed(btn);
            else if(btn.textContent==='제출 마감')setSubmitButtonState(btn,'ready');
          }
          liveNotice('#quizPane');
        }else await renderChineseQuiz(data||[]);
      }
    }else{
      const rpc=isChinese(key)?cPrefix(key)+'_get_final_status':'lg_get_final_status';
      const {data,error}=await sb.rpc(rpc,{p_token:token});
      if(!error&&data?.ok&&valid()&&liveSignature('final',data)!==liveFinalSignature){
        const editing=$('#finalPane [data-submit-exam], #finalPane [data-essay-id]');
        const access=$('#examAccessCode');
        if(!isChinese(key)&&!data.open&&!data.closed&&!data.submitted){
          if($('#finalPane [data-essay-id]'))largePausedDrafts.set(token,collectEssayAnswers());
          await renderLargeFinal(data);
        }else if(!isChinese(key)&&data.submitted){
          largePausedDrafts.delete(token);await renderLargeFinal(data);
        }else if(editing||(access&&(access.value.trim()||document.activeElement===access))){
          if(data.closed){
            liveMarkClosed($('#finalPane [data-submit-exam], #submitEssay'));
            const save=$('#saveDraft');if(save)save.disabled=true;
            if($('#finalPane [data-essay-id]')){clearInterval(draftTimer);draftTimer=null}
          }else{
            const btn=$('#finalPane [data-submit-exam], #submitEssay');
            if(btn?.textContent==='제출 마감')setSubmitButtonState(btn,'ready');
            const save=$('#saveDraft');if(save?.disabled)save.disabled=false;
            if($('#finalPane [data-essay-id]'))resumeLargeDraftAutoSave();
          }
          liveNotice('#finalPane');
        }else if(isChinese(key))await renderChineseFinal(data);
        else await renderLargeFinal(data);
      }
    }
  }catch(e){console.warn('학생 화면 자동 갱신 실패 (재시도 예정):',e)}
  finally{
    liveBusy=false;
    if(liveQueued){liveQueued=false;setTimeout(()=>{if(liveReady())refreshLive()},900)}
  }
}
function releaseLiveChannel(){
  const old=liveChannel;liveChannel=null;liveSocketReady=false;
  if(old){
    const prior=liveRemoving;
    liveRemoving=Promise.resolve(prior).catch(()=>{}).then(()=>sb?.removeChannel(old)).catch(()=>{});
  }
  return liveRemoving||Promise.resolve();
}
function stopLive(keepAttendance=false){
  liveGeneration++;
  if(liveTimer){clearInterval(liveTimer);liveTimer=null}
  if(liveRetryTimer){clearTimeout(liveRetryTimer);liveRetryTimer=null}
  releaseLiveChannel();
  if(!keepAttendance)liveAttendanceRefresh=null;
  liveQuizSignature=null;liveFinalSignature=null;liveLast=0;liveQueued=false;
}
function startLive(){
  if(!sb||!student||!studentToken||$('#studentSection')?.classList.contains('hidden'))return;
  const generation=++liveGeneration,token=studentToken,key=student.course,sem=student.semester_id;
  if(liveTimer)clearInterval(liveTimer);
  const removed=releaseLiveChannel();
  liveReconnectAt=Date.now();
  const valid=()=>generation===liveGeneration&&studentToken===token&&student?.course===key&&Number(student?.semester_id)===Number(sem);
  // 먼저 이전 채널 종료를 기다려 동일 토픽의 재구독 충돌을 방지한다.
  Promise.resolve(removed).then(()=>{
    if(!valid())return;
    liveChannel=sb.channel(liveTopic(sem,key))
      .on('broadcast',{event:'status'},()=>{if(valid())refreshLive()})
      .subscribe((status,error)=>{
        if(!valid())return;
        liveSocketReady=status==='SUBSCRIBED';
        if(liveSocketReady)refreshLive();
        else if(status==='CHANNEL_ERROR'||status==='TIMED_OUT')
          console.warn('수업 알림 연결 재시도 중:',status,error?.message||'');
      });
  }).catch(e=>{if(valid()){liveSocketReady=false;console.warn('실시간 알림 연결 불가:',e)}});
  // 연결이 안 되거나 끊기면 2.5초 간격으로 확인하고 15초마다 재연결을 시도.
  // 정상 연결에서도 출석 최대 약 5초, 시험 약 10초 간격의 보조 조회를 유지.
  liveTimer=setInterval(()=>{
    if(!liveReady())return;
    const maxAge=liveSocketReady?(['attendance','scores'].includes(liveTab())?5000:10000):2500;
    if(Date.now()-liveLast>=maxAge-100)refreshLive();
    if(!liveSocketReady&&Date.now()-liveReconnectAt>=15000)startLive();
  },2500);
  refreshLive();
}
function publishLive(sem,key,kind){
  key=liveCourseKey(key);
  if(!sb||!sem||!COURSES[key])return;
  // DB 트리거에서 직접 알림을 보내며 이것은 보조 알림이다. 구독 대기 없이 HTTP로 바로 전송.
  let channel=null;
  try{
    channel=sb.channel(liveTopic(sem,key));
    Promise.resolve(channel.send({type:'broadcast',event:'status',payload:{kind}}))
      .then(result=>{if(result!=='ok')console.warn('보조 알림 상태:',result)})
      .catch(e=>console.warn('보조 알림 전송 실패:',e))
      .finally(()=>{if(channel)try{sb.removeChannel(channel)}catch(e){}});
  }catch(e){
    if(channel)try{sb.removeChannel(channel)}catch(err){}
    console.warn('보조 알림 준비 실패:',e);
  }
}
let liveSuspended=false;
function resumeLive(){
  if(!liveReady())return;
  const reconnect=liveSuspended||!liveTimer||!liveSocketReady;
  liveSuspended=false;
  // focus/pageshow/visibilitychange가 연속 발생해도 재연결은 한 번만 시작한다.
  if(!liveTimer||(reconnect&&Date.now()-liveReconnectAt>=2000))startLive();
  else refreshLive();
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden)liveSuspended=true;
  else resumeLive();
});
window.addEventListener('pagehide',()=>{liveSuspended=true});
window.addEventListener('pageshow',()=>resumeLive());
window.addEventListener('focus',()=>resumeLive());
window.addEventListener('offline',()=>{liveSuspended=true;liveSocketReady=false});
window.addEventListener('online',()=>resumeLive());
// 학생 화면 자동 갱신 끝

// ---------------- 학생 ----------------
function studentStoreKey(key){return studentQrContext?`class_student_qr_v1_${studentQrContext.semester_id}_${key}`:`class_student_v4_${key}`}
function saveStudentSession(){if(!student||!studentToken)return;try{const value=JSON.stringify({student,token:studentToken});localStorage.setItem(`class_student_qr_v1_${student.semester_id}_${student.course}`,value);localStorage.setItem(`class_student_v4_${student.course}`,value)}catch{}}
function clearStudentSession(key=student?.course||selectedStudentCourse){stopLive();try{const sem=student?.semester_id||studentQrContext?.semester_id;localStorage.removeItem(studentStoreKey(key));localStorage.removeItem(`class_student_v4_${key}`);if(sem)localStorage.removeItem(`class_student_qr_v1_${sem}_${key}`);if(key==='chinese1')localStorage.removeItem('c1_student_v2')}catch{}student=null;studentToken=null}
async function restoreStudent(key){
  if(!sb||!COURSES[key])return;
  const keys=[...new Set([studentStoreKey(key),`class_student_v4_${key}`,...(key==='chinese1'?['c1_student_v2']:[])])];
  const rpc=isChinese(key)?`${cPrefix(key)}_student_me`:'lg_student_me';
  for(const storageKey of keys){
    let x=null;try{x=JSON.parse(localStorage.getItem(storageKey)||'null')}catch{}
    if(!x?.token)continue;
    if(studentQrContext&&x.student?.semester_id!=null&&Number(x.student.semester_id)!==Number(studentQrContext.semester_id))continue;
    const {data,error}=await sb.rpc(rpc,{p_token:x.token});
    if(error)continue;
    if(!data?.ok){try{localStorage.removeItem(storageKey)}catch{}continue}
    if(!isChinese(key)&&data.slot!==course(key).slot)continue;
    if(studentQrContext&&(Number(data.semester_id)!==Number(studentQrContext.semester_id)||key!==studentQrContext.course_key))continue;
    student={id:data.id,login_no:data.login_no,student_no:data.student_no,name:data.name,semester_id:data.semester_id,semester_name:data.semester_name,course:key,course_name:data.course_name||courseLabel(key)};studentToken=x.token;saveStudentSession();openStudentApp();return;
  }
}
function switchStudentTab(tab){$$('#stabs button').forEach(x=>x.classList.toggle('active',x.dataset.tab===tab));$$('.spane').forEach(x=>x.classList.add('hidden'));const p=$('#'+tab+'Pane');if(p)p.classList.remove('hidden');if(tab==='scores')renderStudentScores();if(tab==='pledge')renderStudentPledge();if(tab==='homework'){if(isChinese(student?.course)&&$('#myRoundHomework'))renderMyRoundHomework();else if($('#myLargeHomework'))refreshLargeHomework();}refreshLive();}
async function renderStudentGroup(){
  const box=$('#studentGroupCard');if(!box)return;
  if(!studentToken||isChinese(student.course)){box.classList.add('hidden');box.innerHTML='';return}
  box.classList.remove('hidden');box.innerHTML='<div class="muted">조 번호 확인 중…</div>';
  const {data,error}=await sb.rpc('lg_get_my_group',{p_token:studentToken});
  if(error||!data?.ok){box.innerHTML=`<div class="bad">${esc(data?.message||error?.message||'조 번호를 불러오지 못했습니다.')}</div>`;return}
  const g=data.group_no??'';
  box.innerHTML=`<div class="row"><div><b>내 조 번호</b><div class="muted">자신이 속한 조 번호를 입력하고 저장하세요. 잘못 입력했으면 다시 저장하여 수정할 수 있습니다.</div></div><div class="toolbar"><label style="min-width:140px">조 번호<input id="myGroupNo" type="number" min="1" max="99" step="1" value="${g}" placeholder="예: 3"></label><button id="saveMyGroup" class="primary">조 번호 저장</button></div></div><div id="groupMsg" class="muted" style="margin-top:8px"></div>`;
  $('#saveMyGroup').onclick=async()=>{const v=$('#myGroupNo').value.trim();const n=Number(v);if(!Number.isInteger(n)||n<1||n>99){msg($('#groupMsg'),'조 번호는 1~99 사이의 숫자로 입력하세요.');return}const {data:r,error:e}=await sb.rpc('lg_set_my_group',{p_token:studentToken,p_group_no:n});if(e||!r?.ok){msg($('#groupMsg'),r?.message||e?.message||'저장 실패');return}msg($('#groupMsg'),`${n}조로 저장했습니다.`,true)};
}
function openStudentApp(){
  stopLive();
  $('#loginCard').classList.add('hidden');$('#studentApp').classList.remove('hidden');
  $('#who').textContent=`학번 ${student.student_no||'-'} · ${student.name} · ${courseNameFor(student.course,student.course_name||courseLabel(student.course))} · ${student.semester_name}`;
  $('#sQuizTab').textContent=quizLabel(student.course);$('#sQuizTab').classList.toggle('hidden',!isChinese(student.course));
  $('#sPledgeTab').classList.toggle('hidden',isChinese(student.course));
  renderStudentGroup();
  renderStudentAttendance();
  if(isChinese(student.course))renderChineseQuiz(); else $('#quizPane').innerHTML='';
  renderStudentFinal();renderStudentHomework();if(!isChinese(student.course))renderStudentPledge();renderStudentScores();
  processPendingLinks();
  startLive();
}
$('#loginBtn').onclick=async()=>{
  if(!sb||invalidStudentQr)return;clearMsg($('#loginMsg'));
  const studentNo=$('#sid').value.trim(),name=$('#sname').value.trim(),key=selectedStudentCourse;
  if(!studentNo||!name){msg($('#loginMsg'),'학번과 이름을 입력하세요.');return}
  let r;
  if(studentQrContext)r=await sb.rpc('sm_student_login_from_qr',{p_code:studentQrCode,p_student_no:studentNo,p_name:name});
  else if(isChinese(key))r=await sb.rpc(`${cPrefix(key)}_student_login_v2`,{p_student_no:studentNo,p_name:name});
  else r=await sb.rpc('lg_student_login_v2',{p_slot:course(key).slot,p_student_no:studentNo,p_name:name});
  if(r.error||!r.data?.ok){msg($('#loginMsg'),r.data?.message||r.error?.message||'학번과 이름이 일치하지 않습니다.');return}
  student={id:r.data.id,login_no:r.data.login_no,student_no:r.data.student_no,name:r.data.name,semester_id:r.data.semester_id,semester_name:r.data.semester_name,course:key,course_name:r.data.course_name||courseLabel(key)};studentToken=r.data.token;saveStudentSession();openStudentApp();
};
$('#logoutBtn').onclick=async()=>{if(sb&&studentToken){const rpc=isChinese(student.course)?`${cPrefix(student.course)}_student_logout`:'lg_student_logout';await sb.rpc(rpc,{p_token:studentToken})}clearStudentSession();$('#studentApp').classList.add('hidden');$('#loginCard').classList.remove('hidden')};
$$('#stabs button').forEach(b=>b.onclick=()=>switchStudentTab(b.dataset.tab));

async function renderStudentAttendance(){
  if(!studentToken)return;
  $('#attendancePane').innerHTML=`<div class="card"><h3 class="section-title">출석 단어 입력</h3><div id="week1AutoStudent" class="notice hidden" style="margin-bottom:10px"><b>1·15주차 자동 출석</b><br>수강 정정기간과 기말고사 기간인 1·15주차는 모든 과목에서 1·2·3교시가 자동으로 출석 처리됩니다.</div><div class="grid g2"><label>주차<select id="aw">${weekOpts()}</select></label><label>교시<select id="ap"><option value="1">1교시</option><option value="2">2교시</option><option value="3">3교시</option></select></label></div><div id="attGateHint" class="muted" style="margin-top:10px"></div><div id="attSelectedState" role="status" aria-live="polite" style="font-weight:700;margin-top:8px">상태 확인 중…</div><label style="display:block;margin-top:8px">제시 단어<input id="attword" placeholder="교수자가 출석을 연 뒤 단어 입력" autocomplete="off"></label><button id="attsub" class="primary" style="margin-top:10px">출석 확인</button><div id="attmsg" class="muted" style="margin-top:8px"></div><div class="muted" style="margin-top:6px">※ 서버 저장이 성공한 경우에만 <b>✓ 시작 확인</b> 또는 <b>✓ 종료 확인</b>으로 표시됩니다. 실패하면 입력한 단어는 그대로 남습니다.</div><div id="attweekstatus" style="margin-top:12px"></div></div>`;

  const attendanceToken=studentToken,attendanceCourse=student.course,attendanceWeekEl=$('#aw');
  const attendanceCurrent=()=>studentToken===attendanceToken&&student?.course===attendanceCourse&&$('#aw')===attendanceWeekEl;
  let weekData=[];
  let lastSuccess=null;
  let attendanceSubmitting=false;
  let attendanceRequestSeq=0;

  const badge=(label,state,ok,auto=false)=>{
    // 주차 확정 후에도 이미 확인된 출석은 반드시 '출석 완료'로 표시한다.
    const status=auto?'자동 출석':ok?'출석 완료':state==='open'?'입력 가능':state==='closed'?'마감':'대기';
    const bg=(auto||ok)?'#16a34a':state==='open'?'#2563eb':state==='closed'?'#dc2626':'#6b7280';
    const action=auto?'자동 출석':ok?'✓ 확인 완료':state==='open'?'출석 확인':state==='closed'?'입력 마감':'출석 대기';
    return `<div style="display:flex;flex-direction:column;align-items:center;gap:5px;min-width:106px">
      <b style="color:${bg};font-size:14px">${label} · ${status}</b>
      <button type="button" disabled aria-label="${label} ${status}" style="opacity:1;cursor:default;background:${bg};color:white;border-color:${bg};min-height:38px;padding:7px 10px;width:100%">${action}</button>
    </div>`;
  };

  const drawWeekStatus=()=>{
    const rows=(weekData?.length?weekData:([1,15].includes(Number($('#aw').value))?[1,2,3].map(period=>({period,start_ok:true,end_ok:true,status:'자동 출석'})):[]));
    const auto=[1,15].includes(Number($('#aw').value));
    if(!rows.length){$('#attweekstatus').innerHTML='<div class="muted">선택한 주차의 서버 출석 기록 확인 중…</div>';return;}
    $('#attweekstatus').innerHTML=`<div class="grid g3">${rows.map(x=>`
      <div class="q">
        <b>${x.period}교시</b>
        <div class="row" style="margin-top:8px;gap:6px;flex-wrap:wrap">
          ${badge('시작',x.week_finalized?'closed':x.start_state,x.start_ok,auto)}
          ${badge('종료',x.week_finalized?'closed':x.end_state,x.end_ok,auto)}
        </div>
        <div style="margin-top:8px">현재 상태: <b>${auto?'1·15주차 자동 출석':esc(x.status)}</b></div>
        ${x.start_ok?`<div class="muted">시작 확인: ${fmtDT(x.start_checked_at)}</div>`:''}
        ${x.end_ok?`<div class="muted">종료 확인: ${fmtDT(x.end_checked_at)}</div>`:''}
      </div>`).join('')}</div>`;
  };

  const applyMode=(clear=true)=>{
    const auto=[1,15].includes(Number($('#aw').value));
    $('#week1AutoStudent').classList.toggle('hidden',!auto);
    $('#ap').disabled=auto;$('#attword').disabled=auto;$('#attsub').disabled=auto;
    if(auto){
      $('#attword').value='';
      $('#attGateHint').textContent='1·15주차는 자동 출석입니다.';
      msg($('#attmsg'),'1·15주차는 자동 출석 처리되어 단어 입력이 필요하지 않습니다.',true);
    }else if(clear)clearMsg($('#attmsg'));
  };

  const updateSelectedHint=()=>{
    const w=Number($('#aw').value),p=Number($('#ap').value),x=(weekData||[]).find(v=>Number(v.period)===p);
    const hint=$('#attGateHint'),word=$('#attword'),btn=$('#attsub'),state=$('#attSelectedState');
    const setButton=(label,bg,disabled)=>{
      btn.textContent=label;btn.disabled=disabled;
      btn.style.background=bg;btn.style.borderColor=bg;btn.style.color='white';
    };
    if(attendanceSubmitting){
      btn.disabled=true;btn.textContent='확인 중…';return;
    }
    if([1,15].includes(w)){
      state.innerHTML='<span style="color:#15803d">자동 출석 주차</span>';
      hint.textContent='1·15주차는 수강 정정 및 기말고사 기간으로 1·2·3교시를 자동 출석 처리합니다.';
      word.disabled=true;word.placeholder='자동 출석 주차 단어 입력 불필요';
      setButton('자동 출석', '#16a34a',true);
      return;
    }
    if(!x){state.textContent=`${p}교시 · 서버 기록 확인 중`;hint.textContent='현재 출석 기록을 확인하고 있습니다.';word.disabled=true;setButton('상태 확인 중','#6b7280',true);return;}
    const startDone=!!x?.start_ok,endDone=!!x?.end_ok;
    const open=[];
    if(x?.start_state==='open'&&!startDone)open.push('시작');
    if(x?.end_state==='open'&&!endDone)open.push('종료');
    // 주차 확정은 새로운 입력만 막으며 이미 완료한 기록은 유지한다.
    const isFinalized=!!x?.week_finalized;
    const allDone=startDone&&endDone;
    const hasOpen=!isFinalized&&open.length>0;
    const hasClosed=isFinalized || x?.start_state==='closed'||x?.end_state==='closed';
    const status=allDone?'출석 완료':hasOpen?'입력 가능':hasClosed?'마감':'대기';
    const color=status==='출석 완료'?'#16a34a':status==='입력 가능'?'#2563eb':status==='마감'?'#dc2626':'#6b7280';
    state.innerHTML=`<span style="color:${color}">${p}교시 · ${status}</span>`;
    word.disabled=!hasOpen;
    if(allDone){
      hint.innerHTML='<b style="color:#15803d">✓ 시작·종료 출석이 모두 완료되었습니다.</b>';
      word.placeholder='출석 확인 완료';
      setButton('✓ 출석 완료','#16a34a',true);
    }else if(hasOpen){
      hint.innerHTML=`<b style="color:#2563eb">${open.join('·')} 출석 입력 가능</b> · 단어를 입력한 다음 반드시 출석 확인 버튼을 누르세요.`;
      word.placeholder=`현재 ${open.join('·')} 출석 단어 입력`;
      // 서버에 아직 필요한 시작/종료 출석이 열려 있으면 이전 성공 기록 때문에 새 인증을 막지 않는다.
      setButton('출석 확인','#2563eb',false);
    }else if(!isFinalized&&((startDone&&!endDone&&x?.end_state!=='closed')||(!startDone&&endDone&&x?.start_state!=='closed'))){
      const kind=startDone?'시작':'종료';
      state.innerHTML=`<span style="color:#16a34a">${p}교시 · ${kind} 확인 완료</span>`;
      hint.innerHTML=`<b style="color:#15803d">✓ ${kind} 출석 확인 완료</b> · 다음 출석이 열리면 입력할 수 있습니다.`;
      word.placeholder='다음 출석 대기';
      setButton(`✓ ${kind} 확인 완료`,'#16a34a',true);
    }else if(hasClosed){
      hint.innerHTML='<b style="color:#dc2626">출석 입력이 마감되었습니다. 이미 완료된 확인 기록은 유지됩니다.</b>';
      word.placeholder='출석 입력 마감';
      setButton('입력 마감','#dc2626',true);
    }else{
      hint.textContent='교수자가 시작 또는 종료 출석을 열면 입력할 수 있습니다.';
      word.placeholder='교수자가 출석을 연 뒤 단어 입력';
      setButton('출석 대기','#6b7280',true);
    }
  };

  const refresh=async(clear=true)=>{
    const weekEl=$('#aw');
    if(!weekEl||!attendanceCurrent())return false;
    if(clear){applyMode(true);updateSelectedHint();}
    const request=++attendanceRequestSeq,token=studentToken,key=student.course,week=Number(weekEl.value);
    const current=()=>request===attendanceRequestSeq&&studentToken===token&&student?.course===key&&$('#aw')===weekEl&&Number(weekEl.value)===week;
    const rpc=isChinese(key)?`${cPrefix(key)}_get_attendance_week_v2`:'lg_get_attendance_week_v2';
    try{
      const {data,error}=await sb.rpc(rpc,{p_token:token,p_week:week});
      if(!current())return false;
      if(error||!Array.isArray(data)||data.length!==3||![1,2,3].every(p=>data.some(r=>Number(r.period)===p&&typeof r.start_ok==='boolean'&&typeof r.end_ok==='boolean'))){if(clear)$('#attweekstatus').innerHTML='<div class="bad">서버 출석 기록을 확인하지 못했습니다. 연결되면 다시 확인합니다.</div>';return false;}
      weekData=data;
      if(!attendanceSubmitting){drawWeekStatus();updateSelectedHint();}
      return true;
    }catch(e){if(current()&&clear)$('#attweekstatus').textContent='출석 상태 확인 중입니다. 연결되면 다시 확인합니다.';return false;}
  };

  $('#aw').onchange=()=>{lastSuccess=null;weekData=[];$('#attword').value='';drawWeekStatus();updateSelectedHint();refresh(true)};
  $('#ap').onchange=()=>{lastSuccess=null;updateSelectedHint();refresh(false)};
  $('#attword').onfocus=()=>refresh(false);
  $('#attword').oninput=()=>{if(lastSuccess){lastSuccess=null;updateSelectedHint()}};

  $('#attsub').onclick=async()=>{
    if(!attendanceCurrent()||attendanceSubmitting||[1,15].includes(Number($('#aw').value))||$('#attsub').disabled)return;
    const word=$('#attword').value.trim();
    if(!word){msg($('#attmsg'),'단어를 입력하세요.');return}
    const btn=$('#attsub'),weekEl=$('#aw'),periodEl=$('#ap'),wordEl=$('#attword');
    const actionKey=`attendance:${studentToken}:${weekEl.value}:${periodEl.value}`;
    if(activeWriteOperations.has(actionKey))return;
    attendanceSubmitting=true;++attendanceRequestSeq;activeWriteOperations.add(actionKey);
    const oldText=btn.textContent;
    btn.disabled=true;weekEl.disabled=true;periodEl.disabled=true;wordEl.disabled=true;btn.textContent='확인 중…';
    clearMsg($('#attmsg'));
    try{
      const rpc=isChinese(attendanceCourse)?`${cPrefix(attendanceCourse)}_check_attendance`:'lg_check_attendance';
      const week=Number(weekEl.value),period=Number(periodEl.value);
      const {data,error}=await sb.rpc(rpc,{p_token:attendanceToken,p_week:week,p_period:period,p_word:word});
      if(!attendanceCurrent())return;
      if(error||!data?.ok){
        lastSuccess=null;
        msg($('#attmsg'),`${data?.message||error?.message||'확인 실패'} · 입력한 단어는 지우지 않았습니다.`);
        return;
      }
      // Confirm the exact week/period and direction from the persisted record, not the write acknowledgement.
      const verified=await refresh(false);
      if(!attendanceCurrent())return;
      const row=weekData.find(r=>Number(r.period)===period);
      const flag=data.kind==='start'?'start_ok':data.kind==='end'?'end_ok':null;
      const time=data.kind==='start'?row?.start_checked_at:row?.end_checked_at;
      if(!verified||!flag||row?.[flag]!==true||!time){
        lastSuccess=null;
        msg($('#attmsg'),'서버 저장 상태를 재확인하지 못했습니다. 입력 단어를 유지합니다. 출석 기록을 다시 확인해 주세요.');
        return;
      }
      wordEl.value='';
      lastSuccess={week,period,kind:data.kind};
      const kind=data.kind==='start'?'시작':'종료';
      msg($('#attmsg'),`✅ ${week}주차 ${period}교시 ${kind} 출석 서버 저장 확인 · ${fmtDT(time)}`,true);
      renderStudentScores();
    }catch(e){
      lastSuccess=null;
      if(attendanceCurrent())msg($('#attmsg'),`서버 연결에 실패했습니다. 다시 눌러주세요. 입력한 단어는 지우지 않았습니다. (${e?.message||'통신 오류'})`);
    }finally{
      attendanceSubmitting=false;activeWriteOperations.delete(actionKey);
      if(!attendanceCurrent())return;
      weekEl.disabled=false;periodEl.disabled=false;wordEl.disabled=false;
      applyMode(false);
      if(!lastSuccess)btn.textContent=oldText==='확인 중…'?'출석 확인':oldText;
      drawWeekStatus();
      updateSelectedHint();
    }
  };
  liveAttendanceRefresh=()=>!attendanceCurrent()||attendanceSubmitting?Promise.resolve():refresh(false);
  refresh(true);
}

// 답안 제출 상태는 서버 확인 결과를 기준으로만 초록색 "완료"로 바꾼다.
const completedSubmitButton=()=>'<button type="button" disabled aria-label="서버 저장 확인 완료" style="background:#15803d;border:1px solid #15803d;color:#fff;opacity:1;cursor:default;font-weight:800">완료</button>';
function setSubmitButtonState(btn,state){
  if(!btn)return;
  btn.disabled=state!=='ready';
  btn.textContent=state==='done'?'완료':state==='pending'?'제출 중…':'제출';
  btn.style.background=state==='done'?'#15803d':'#2563eb';
  btn.style.borderColor=state==='done'?'#15803d':'#2563eb';
  btn.style.color='#fff';btn.style.opacity='1';btn.style.fontWeight='800';
  btn.setAttribute('aria-label',state==='done'?'서버 저장 확인 완료':state==='pending'?'서버 저장 중':'답안 제출');
}
async function verifyChineseExamSubmission(p,isFinal,qid){
  try {
    const r=isFinal?await sb.rpc(`${p}_get_final_status`,{p_token:studentToken}):await sb.rpc(`${p}_get_quiz_result`,{p_token:studentToken,p_quiz_id:qid});
    if(r.error||!r.data?.ok|| (isFinal&&!r.data.submitted))return {ok:false};
    return {ok:true,submitted_at:r.data.submitted_at};
  } catch(e){return {ok:false}}
}
function questionUI(n,prefix){return Array.from({length:n},(_,i)=>`<div class="q"><b>${i+1}번</b><div class="choices">${['A','B','C','D'].map(c=>`<label class="choice"><input type="radio" name="${prefix}${i}" value="${c}">${c}</label>`).join('')}</div></div>`).join('')}
function collectAnswers(n,prefix){const a=[];for(let i=0;i<n;i++){const c=document.querySelector(`input[name="${prefix}${i}"]:checked`);if(!c)return null;a.push(c.value)}return a}
function mcResult(r,ans){return `<div class="score">${r.score}/${r.total}점</div>${ans.map((a,i)=>`<div>${i+1}번: 선택 ${esc(a)} ${a===r.correct[i]?'✅':`❌ → 정답 <b>${esc(r.correct[i])}</b>`}</div>`).join('')}`}
async function renderChineseQuiz(preloaded=null){
  if(!studentToken||!isChinese(student.course))return;
  const p=cPrefix(student.course),{data,error}=preloaded!==null?{data:preloaded,error:null}:await sb.rpc(`${p}_list_open_quizzes`,{p_token:studentToken});
  if(error){$('#quizPane').innerHTML=`<div class="card bad">${esc(error.message)}</div>`;return}
  liveQuizSignature=liveSignature('quiz',data);
  $('#quizPane').innerHTML=`<div class="card"><h3 class="section-title">${quizLabel(student.course)}</h3>${(data||[]).length?(data||[]).map(q=>{
    const time=q.submitted_at?fmtDT(q.submitted_at):'';
    const state=q.submitted?(q.manual_grade?`<span class="ok">교수자 수동 인정 · ${q.score}/${q.total}점</span><button data-qresult="${q.id}">인정 점수 보기</button>`:(q.closed?`${completedSubmitButton()}<span class="ok">${q.score}/${q.total}점</span><button data-qresult="${q.id}">정답·오답 보기</button>`:`${completedSubmitButton()}<span class="muted">서버 저장 확인${time?` · ${time}`:''}</span><span class="badge">교수자 마감 후 결과 공개</span>`)):`<button data-q="${q.id}" data-total="${q.total}" class="primary">응시</button>`;
    return `<div class="q"><div class="row"><b>제${q.round}차 · ${q.total}문항</b><div class="toolbar">${state}</div></div><div id="qarea${q.id}"></div></div>`
  }).join(''):'<div class="muted">현재 공개된 시험이 없습니다.</div>'}</div>`;
  $('#quizPane').querySelectorAll('[data-q]').forEach(b=>b.onclick=()=>showChineseExam(Number(b.dataset.q),Number(b.dataset.total),false));
  $('#quizPane').querySelectorAll('[data-qresult]').forEach(b=>b.onclick=()=>showChineseQuizResult(Number(b.dataset.qresult)));
}
function showChineseExam(qid,n,isFinal){
  const p=cPrefix(student.course),area=isFinal?$('#finalPane'):$('#qarea'+qid),prefix=isFinal?'f-':`q${qid}-`;
  // 회차별 답안지는 독립적으로 유지한다. 다른 시험의 응시 화면을 다시 그리지 않는다.
  area.innerHTML=(isFinal?(student.course==='chinese2'?`<div class="card"><h3>기말고사 20문항</h3>${examLaptopGuide(false)}`:`<div class="card"><h3>기말고사 · ${n}문항</h3>`):'')+questionUI(n,prefix)+`<button type="button" data-submit-exam class="primary">제출</button><div data-exam-message aria-live="polite" style="margin-top:10px"></div>`+(isFinal?'</div>':'');
  const btn=area.querySelector('[data-submit-exam]'), examMessage=area.querySelector('[data-exam-message]');
  setSubmitButtonState(btn,'ready');
  btn.onclick=async()=>{
    const actionKey=`exam:${studentToken}:${isFinal?'final':qid}`;
    if(btn.disabled||activeWriteOperations.has(actionKey))return;
    const ans=collectAnswers(n,prefix);
    if(!ans){msg(examMessage,'모든 문항에 답하세요.');return}
    if(!confirm('답안을 제출하면 다시 수정할 수 없습니다. 제출할까요?'))return;
    if(activeWriteOperations.has(actionKey))return;
    activeWriteOperations.add(actionKey);
    setSubmitButtonState(btn,'pending');
    examMessage.textContent='서버에 답안을 저장하고 있습니다. 이 화면을 닫지 마세요.';examMessage.className='muted';
    let r;
    try{r=isFinal?await sb.rpc(`${p}_submit_final`,{p_token:studentToken,p_answers:ans}):await sb.rpc(`${p}_submit_quiz`,{p_token:studentToken,p_quiz_id:qid,p_answers:ans});}
    catch(e){activeWriteOperations.delete(actionKey);setSubmitButtonState(btn,'ready');msg(examMessage,'네트워크 오류입니다. 제출 여부를 확인한 뒤 다시 시도하세요.');return}
    if(r.error||!r.data?.ok){
      activeWriteOperations.delete(actionKey);
      setSubmitButtonState(btn,'ready');
      msg(examMessage,r.data?.message||r.error?.message||'제출이 확인되지 않았습니다. 답안을 유지한 상태에서 다시 확인하세요.');
      return;
    }
    examMessage.textContent='서버에 저장된 답안을 다시 확인하고 있습니다…';examMessage.className='muted';
    const verified=await verifyChineseExamSubmission(p,isFinal,qid);
    if(!verified.ok){
      activeWriteOperations.delete(actionKey);
      setSubmitButtonState(btn,'ready');
      msg(examMessage,'제출 요청은 처리됐지만 서버 저장 상태를 재확인하지 못했습니다. 먼저 새로고침해서 제출 상태를 확인하세요.');
      return;
    }
    const t=fmtDT(verified.submitted_at||r.data.submitted_at);
    setSubmitButtonState(btn,'done');
    area.innerHTML=`<div class="card"><div class="row">${completedSubmitButton()}<span class="ok"><b>서버 저장 확인</b></span></div><div class="muted" style="margin-top:8px">서버 저장 시각: ${esc(t)}</div><div class="notice" style="margin-top:10px">교수님이 답안 제출을 마감한 뒤 점수와 정답·오답을 확인할 수 있습니다.</div></div>`;
    if(!isFinal){
      const openButton=$(`[data-q="${qid}"]`);
      if(openButton)openButton.outerHTML=`${completedSubmitButton()}<span class="muted">서버 저장 확인 · ${esc(t)}</span>`;
      if(isChinese(student?.course) && $('#myRoundHomework'))renderMyRoundHomework();
    }
    renderStudentScores();
  };
}
async function showChineseQuizResult(qid){
  const p=cPrefix(student.course),{data,error}=await sb.rpc(`${p}_get_quiz_result`,{p_token:studentToken,p_quiz_id:qid});
  if(error||!data?.ok)return;
  if(!data.closed){$('#qarea'+qid).innerHTML=`<div class="card">${completedSubmitButton()}<div class="muted">서버 저장 시각: ${esc(fmtDT(data.submitted_at))}</div><div class="notice">교수자 마감 후 결과가 공개됩니다.</div></div>`;return}
  if(data.manual_grade){
    $('#qarea'+qid).innerHTML=`<div class="card"><div class="score">${data.score}/${data.total}점</div><div class="notice">교수자가 답안 미저장 상황을 확인하고 수동으로 인정한 점수입니다. 실제 제11차 답안·문항별 정오 기록은 저장되지 않았습니다.</div></div>`;
    return;
  }
  $('#qarea'+qid).innerHTML=`<div class="card">${completedSubmitButton()}${mcResult(data,data.answers)}</div>`
}

async function renderStudentFinal(){if(!studentToken)return;if(isChinese(student.course))return renderChineseFinal();return renderLargeFinal();}
async function renderChinese2Final(preloaded=null){
  const p=cPrefix(student.course),{data,error}=preloaded!==null?{data:preloaded,error:null}:await sb.rpc(`${p}_get_final_status`,{p_token:studentToken});
  if(error||!data?.ok){$('#finalPane').innerHTML='<div class="card bad">기말고사 상태를 확인할 수 없습니다.</div>';return}
  liveFinalSignature=liveSignature('final',data);
  if(data.submitted){
    if(!data.closed){$('#finalPane').innerHTML=`<div class="card"><h3>기말고사</h3>${examLaptopGuide(false)}${completedSubmitButton()}<div class="muted">서버 저장 시각: ${esc(fmtDT(data.submitted_at))}</div><div class="notice" style="margin-top:10px">교수님이 답안 제출을 마감한 뒤 점수와 정답·오답이 공개됩니다.</div></div>`;return}
    $('#finalPane').innerHTML=`<div class="card"><h3>기말고사</h3>${examLaptopGuide(false)}${completedSubmitButton()}<div class="ok">${data.score}/20 · ${fmt(data.converted)}/30</div>${mcResult(data,data.answers)}</div>`;return
  }
  if(data.closed){$('#finalPane').innerHTML=`<div class="card"><h3>기말고사</h3>${examLaptopGuide(false)}<div class="bad">기말고사 답안 제출이 마감되었습니다.</div></div>`;return}
  if(data.open){$('#finalPane').innerHTML=`<div class="card">${examLaptopGuide(false)}<button id="startFinal" class="primary">기말고사 시작</button></div>`;$('#startFinal').onclick=()=>showChineseExam(1,20,true);return}
  $('#finalPane').innerHTML=`<div class="card">${examLaptopGuide(false)}<div class="muted">기말고사가 아직 공개되지 않았습니다.</div></div>`
}
async function renderChineseFinal(preloaded=null){
  if(student.course==='chinese2')return renderChinese2Final(preloaded);
  const p=cPrefix(student.course),{data,error}=preloaded!==null?{data:preloaded,error:null}:await sb.rpc(`${p}_get_final_status`,{p_token:studentToken});
  if(error||!data?.ok){$('#finalPane').innerHTML='<div class="card bad">기말고사 상태를 확인할 수 없습니다.</div>';return}
  liveFinalSignature=liveSignature('final',data);
  const n=Number(data.total)||20,head='<div class="card"><h3 class="section-title">기말고사</h3>';
  if(data.submitted){
    $('#finalPane').innerHTML=head+`<div class="q"><div class="row"><b>기말고사 · ${n}문항</b>${completedSubmitButton()}</div>`+(data.closed?`<div class="ok">${fmt(data.converted)}/30점 (환산)</div>${mcResult(data,data.answers||[])}`:`<div class="muted">서버 저장 확인 · ${esc(fmtDT(data.submitted_at))}</div><div class="notice">교수자 마감 후 점수와 정답·오답이 공개됩니다.</div>`)+'</div></div>';return;
  }
  if(data.closed){$('#finalPane').innerHTML=head+'<div class="bad">기말고사 답안 제출이 마감되었습니다.</div></div>';return}
  if(data.open){$('#finalPane').innerHTML=head+`<div class="q"><div class="row"><b>기말고사 · ${n}문항</b><button id="startFinal" class="primary">응시</button></div></div></div>`;$('#startFinal').onclick=()=>showChineseExam(1,n,true);return}
  $('#finalPane').innerHTML=head+'<div class="muted">기말고사 시작 대기 중입니다.</div></div>';
}
const largePausedDrafts=new Map();
async function renderLargeFinal(preloaded=null){
  clearInterval(draftTimer);draftTimer=null;largeExamAccessCode='';
  const {data,error}=preloaded!==null?{data:preloaded,error:null}:await sb.rpc('lg_get_final_status',{p_token:studentToken});
  if(error||!data?.ok){$('#finalPane').innerHTML='<div class="card bad">기말고사 상태를 확인할 수 없습니다.</div>';return}
  liveFinalSignature=liveSignature('final',data);
  if(data.submitted){$('#finalPane').innerHTML=`<div class="card"><h3 class="section-title">논술형 기말고사</h3>${completedSubmitButton()}<div class="ok" style="margin-top:8px">서버 저장 확인${data.submitted_at?` · ${esc(fmtDT(data.submitted_at))}`:''}</div><div class="muted" style="margin-top:8px">${!data.results_published?'기말고사 점수는 교수자 최종 승인 후 공개됩니다.':`최종 기말고사 점수 ${data.final_score==null?'-':fmt(data.final_score)} / 30`}</div></div>`;return}
  if(data.closed){$('#finalPane').innerHTML=`<div class="card"><h3 class="section-title">논술형 기말고사</h3><div class="bad">기말고사 답안 제출이 마감되었습니다. 임시저장 및 최종제출을 할 수 없습니다.</div></div>`;return}
  if(!data.open){$('#finalPane').innerHTML=`<div class="card"><div class="muted">기말고사가 아직 공개되지 않았습니다.</div></div>`;return}
  $('#finalPane').innerHTML=`<div class="card"><h3 class="section-title">논술형 기말고사</h3>${data.needs_code?'<label style="display:block;margin-top:12px">시험 접속코드<input id="examAccessCode" autocomplete="off"></label>':''}<button id="openEssay" class="primary" style="margin-top:10px">문제 열기</button><div id="essayStartMsg" class="muted" style="margin-top:8px"></div></div>`;
  $('#openEssay').onclick=()=>{largeExamAccessCode=data.needs_code?$('#examAccessCode').value.trim():'';startLargeEssay()};
  if(!data.needs_code){$('#openEssay').hidden=true;await startLargeEssay();if($('#openEssay'))$('#openEssay').hidden=false;}
}
function essayParts(prompt){
  const lines=String(prompt||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  const a=lines.filter(x=>/^[①②③④⑤⑥⑦⑧⑨⑩]/.test(x));
  const b=lines.filter(x=>/^\([1-4]\)/.test(x));
  if(a.length===13&&lines.some(x=>x.includes('時(시)·習(습)과 常(상)의 관계')))return {lines,labels:a};
  if(a.length===10&&b.length===4&&lines.some(x=>x.includes('다음 열 가지 주제')))return {lines,labels:[...b,...a]};
  return null;
}
function renderEssayQuestion(q,i,answers){
  const parts=essayParts(q.prompt),id=String(q.id),raw=String(answers[id]||'');
  if(!parts)return '<div class="q"><div class="row"><b style="white-space:pre-wrap">'+esc(String(q.prompt).replace(/^\d+\.\s*/, (m)=>'' )&& (i+1)+'. '+String(q.prompt).replace(/^\d+\.\s*/,''))+'</b><span class="badge">'+fmt(q.max_score,0)+'점</span></div><textarea data-essay-id="'+esc(id)+'" placeholder="답안을 작성하세요">'+esc(raw)+'</textarea><div class="muted right"><span data-count-for="'+esc(id)+'">'+raw.length+'</span>자</div></div>';
  const marker='\n\n[항목별 답안]\n',pos=raw.indexOf(marker);
  let values={};if(pos>=0){try{values=JSON.parse(raw.slice(pos+marker.length))}catch(e){}}
  const legacy=pos<0?raw:'';
  let n=0;
  return '<div class="q">'+parts.lines.map((line,j)=>{
    if(line==='답:')return '';
    if(!parts.labels.includes(line))return '<div style="white-space:pre-wrap;margin:12px 0;font-weight:bold">'+esc(j===0?(i+1)+'. '+line.replace(/^\d+\.\s*/,''):line)+'</div>';
    const key=String(++n),v=String(values[key]||'');
    return '<label style="display:block;margin:14px 0 5px;font-weight:bold">'+esc(line)+'</label><textarea style="min-height:90px" data-essay-id="'+esc(id+'::'+key)+'" data-essay-parent="'+esc(id)+'" data-essay-part="'+key+'" data-essay-label="'+esc(line)+'" placeholder="답안을 작성하세요">'+esc(v)+'</textarea><div class="muted right"><span data-count-for="'+esc(id+'::'+key)+'">'+v.length+'</span>자</div>';
  }).join('')+(legacy?'<label>기존 임시 답안 (보존)</label><textarea data-essay-id="'+esc(id+'::legacy')+'" data-essay-parent="'+esc(id)+'" data-essay-part="legacy" data-essay-label="기존 임시 답안">'+esc(legacy)+'</textarea>':'')+'</div>';
}
async function startLargeEssay(){
  const {data,error}=await sb.rpc('lg_get_final_exam',{p_token:studentToken,p_access_code:largeExamAccessCode});
  if(error||!data?.ok){msg($('#essayStartMsg'),data?.message||error?.message||'시험을 열 수 없습니다.');return}
  const qs=data.questions||[],answers={...(data.answers||{}),...(largePausedDrafts.get(studentToken)||{})};
  largePausedDrafts.delete(studentToken);
  $('#finalPane').innerHTML=`<div class="card essay"><div class="row"><div><h3 class="section-title">논술형 기말고사</h3><div class="muted">전체 ${fmt(qs.reduce((s,q)=>s+Number(q.max_score||0),0),0)}점</div></div><div id="draftStatus" class="muted">답안 작성 중</div></div>${qs.map((q,i)=>renderEssayQuestion(q,i,answers)).join('')}<div class="row"><button id="saveDraft">임시저장</button><button id="submitEssay" class="primary">제출</button></div><div id="essayMsg" class="muted" style="margin-top:8px"></div></div>`;
  $('#finalPane').querySelectorAll('[data-essay-id]').forEach(t=>t.oninput=()=>{const c=$(`[data-count-for="${CSS.escape(t.dataset.essayId)}"]`);if(c)c.textContent=t.value.length});
  $('#saveDraft').onclick=()=>saveLargeDraft(false);setSubmitButtonState($('#submitEssay'),'ready');$('#submitEssay').onclick=submitLargeEssay;
  clearInterval(draftTimer);draftTimer=setInterval(()=>saveLargeDraft(true),30000);
}
function collectEssayAnswers(){const o={},groups={};$('#finalPane').querySelectorAll('[data-essay-id]').forEach(t=>{const p=t.dataset.essayParent;if(!p){o[t.dataset.essayId]=t.value;return}const g=groups[p]||(groups[p]={values:{},lines:[]});g.values[t.dataset.essayPart]=t.value;g.lines.push(t.dataset.essayLabel+'\n답: '+t.value)});Object.entries(groups).forEach(([id,g])=>{o[id]=g.lines.join('\n\n')+'\n\n[항목별 답안]\n'+JSON.stringify(g.values)});return o}
function resumeLargeDraftAutoSave(){
  if(!draftTimer&&$('#submitEssay'))draftTimer=setInterval(()=>saveLargeDraft(true),30000);
}
async function saveLargeDraft(auto=false){
  const key=`draft:${studentToken}`,btn=$('#saveDraft');
  if(activeWriteOperations.has(key)||activeWriteOperations.has(`essay:${studentToken}`))return;
  activeWriteOperations.add(key);
  if(btn&&!auto){btn.disabled=true;btn.textContent='저장 중…'}
  try{
    const answers=collectEssayAnswers();
    const {data,error}=await sb.rpc('lg_save_final_draft',{p_token:studentToken,p_access_code:largeExamAccessCode,p_answers:answers});
    const el=$('#draftStatus')||$('#essayMsg');
    if(error||!data?.ok){
      if(data?.closed){clearInterval(draftTimer);draftTimer=null;renderLargeFinal();return}
      if(!auto)msg(el,data?.message||error?.message||'임시저장 실패');
      return;
    }
    if(el){el.textContent=`${auto?'자동':'임시'}저장 완료 ${new Date().toLocaleTimeString()}`;el.className='ok'}
  }catch(e){if(!auto)msg($('#draftStatus')||$('#essayMsg'),e?.message||'임시저장 통신 오류')}
  finally{
    activeWriteOperations.delete(key);
    if(btn?.isConnected){btn.disabled=false;btn.textContent='임시저장'}
  }
}
async function submitLargeEssay(){
  const btn=$('#submitEssay'),actionKey=`essay:${studentToken}`;
  if(!btn||btn.disabled||activeWriteOperations.has(actionKey))return;
  if(!confirm('최종 제출하면 다시 수정할 수 없습니다. 제출할까요?'))return;
  if(activeWriteOperations.has(actionKey))return;
  activeWriteOperations.add(actionKey);
  // 자동 임시저장은 최종 제출과 동시에 실행되면 안 된다.
  clearInterval(draftTimer);draftTimer=null;
  const answers=collectEssayAnswers();
  setSubmitButtonState(btn,'pending');
  const statusEl=$('#essayMsg');if(statusEl){statusEl.className='muted';statusEl.textContent='서버에 답안을 저장하고 있습니다. 잠시 그대로 두세요.'}
  let r;
  try{r=await sb.rpc('lg_submit_final',{p_token:studentToken,p_access_code:largeExamAccessCode,p_answers:answers})}
  catch(e){activeWriteOperations.delete(actionKey);setSubmitButtonState(btn,'ready');resumeLargeDraftAutoSave();msg($('#essayMsg'),'네트워크 오류입니다. 제출 상태 확인 후 다시 시도하세요.');return}
  if(r.error||!r.data?.ok){
    activeWriteOperations.delete(actionKey);
    setSubmitButtonState(btn,'ready');
    if(r.data?.closed){clearInterval(draftTimer);draftTimer=null;renderLargeFinal();return}
    resumeLargeDraftAutoSave();
    msg($('#essayMsg'),r.data?.message||r.error?.message||'제출되지 않았습니다.');
    return;
  }
  let verified=false,storedTime=r.data.submitted_at;
  try{
    const check=await sb.rpc('lg_get_final_status',{p_token:studentToken});
    verified=!check.error&&check.data?.ok===true&&check.data?.submitted===true;
    if(verified)storedTime=check.data.submitted_at||storedTime;
  }catch(e){}
  if(!verified){
    activeWriteOperations.delete(actionKey);
    setSubmitButtonState(btn,'ready');
    resumeLargeDraftAutoSave();
    msg($('#essayMsg'),'제출 요청은 처리됐지만 서버 저장 상태를 재확인하지 못했습니다. 새로고침 후 제출 상태를 확인하세요.');
    return;
  }
  clearInterval(draftTimer);draftTimer=null;
  setSubmitButtonState(btn,'done');
  $('#finalPane').innerHTML=`<div class="card"><div class="row">${completedSubmitButton()}<span class="ok"><b>기말고사 답안 서버 저장 확인</b></span></div><div class="muted" style="margin-top:8px">서버 저장 시각: ${esc(fmtDT(storedTime))}</div></div>`;
  renderStudentScores();
}

let homeworkReadSeq=0;
function homeworkStatusTile(label,done,status,detail=''){return '<div role="status" style="background:'+(done?'#15803d':'#dc2626')+';color:#fff;border-radius:10px;padding:12px 8px;text-align:center;overflow-wrap:anywhere"><b>'+esc(label)+'</b><div style="margin-top:4px">'+esc(status)+'</div>'+(detail?'<div style="font-size:12px;margin-top:4px">'+esc(detail)+'</div>':'')+'</div>'}
let largeHomeworkReadSeq=0;
async function refreshLargeHomework(){const box=$('#myLargeHomework'),token=studentToken,key=student?.course,seq=++largeHomeworkReadSeq;if(!box||!token||isChinese(key))return false;try{const {data,error}=await sb.rpc('lg_get_student_summary',{p_token:token});if(seq!==largeHomeworkReadSeq||studentToken!==token||student?.course!==key||$('#myLargeHomework')!==box)return false;if(error||!data?.ok){box.innerHTML='<div class="bad">서버 제출 상태 확인 실패 · 현황 확인을 다시 누르세요.</div>';return false}box.innerHTML=homeworkStatusTile('기말 과제',!!data.homework_done,data.homework_done?'과제 제출 완료':'과제 미제출',data.homework_done?'서버 저장 확인 · '+fmt(data.homework_score,0)+' / 20점':'실물 과제 검사 후 QR 촬영');return !!data.homework_done}catch(e){if(seq===largeHomeworkReadSeq&&$('#myLargeHomework')===box)box.textContent='서버 상태 확인 실패 · 다시 확인하세요.';return false}}
async function renderMyRoundHomework(){
  const box=$('#myRoundHomework');if(!box||!studentToken||!isChinese(student?.course))return;
  const token=studentToken,key=student.course,request=++homeworkReadSeq;
  try{
    const {data,error}=await sb.rpc('sm_round_homework_mine',{p_course:key,p_token:token});
    if(request!==homeworkReadSeq||studentToken!==token||student?.course!==key||$('#myRoundHomework')!==box)return;
    if(error||!data?.ok){box.innerHTML='<div class="bad">'+esc(error?.message||data?.message||'과제 현황 확인 실패')+'</div>';return}
    const rows=data.rows||[],done=rows.filter(r=>r.recognition_source).length;
    box.innerHTML=`<div class="q"><b>제출 완료 ${done}/${rows.length}회 · 현재 과제 점수 ${rows.length?fmt(done/rows.length*20):'0'} / 20</b><div class="muted">마감된 성적 반영 ${quizLabel(key)} 기준 · 검사 기회가 남아 있으면 잠정 점수</div></div>`+
      (rows.length?`<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(105px,1fr));gap:8px;margin-top:10px">${rows.map(r=>homeworkStatusTile('제'+r.round+'차',!!r.recognition_source,r.recognition_source==='perfect'?'자동 제출 완료':r.recognition_source==='qr'?'QR 제출 완료':r.recognition_source==='legacy'?'기존 제출 인정':'미제출 · QR 필요',r.score==null?'미응시':r.score+'/'+r.total+'점')).join('')}</div>`:'<div class="muted">마감된 '+quizLabel(key)+(key==='chinese2'?'이':'가')+' 없습니다.</div>');return true;
  }catch(e){if(request===homeworkReadSeq&&$('#myRoundHomework')===box)box.textContent='과제 현황 확인 중 오류가 발생했습니다. 다시 확인해주세요.'}
}
async function renderStudentHomework(){
  if(!studentToken)return;
  if(isChinese(student.course)){
    $('#homeworkPane').innerHTML='<div class="card"><div class="row"><h3 class="section-title">차수별 과제물 제출</h3><button id="refreshRoundHw">현황 확인</button></div><div class="notice">'+quizLabel(student.course)+' 만점은 해당 차수 과제물 자동 제출 완료. 그 외 학생은 교수자에게 과제물을 검사받은 후 해당 차수 QR을 촬영하세요.</div><div id="hwmsg" class="muted" style="margin-top:8px"></div><div id="myRoundHomework" style="margin-top:10px">과제 현황 확인 중…</div></div>';
    $('#refreshRoundHw').onclick=renderMyRoundHomework;
    await renderMyRoundHomework();
  }else{
    $('#homeworkPane').innerHTML='<div class="card"><div class="row"><h3 class="section-title">기말 과제 제출 확인</h3><button id="refreshLargeHw">현황 확인</button></div><div id="myLargeHomework">서버 제출 상태 확인 중…</div><div id="hwmsg" class="muted" style="margin-top:8px"></div></div>';$('#refreshLargeHw').onclick=refreshLargeHomework;await refreshLargeHomework();
  }
}
async function claimRoundHomework(quizId,qr){
  const token=studentToken,key=student.course,op='round-homework:'+token+':'+quizId;
  if(activeWriteOperations.has(op))return;
  activeWriteOperations.add(op);
  try{
    const {data,error}=await sb.rpc('sm_round_homework_claim',{p_course:key,p_token:token,p_quiz_id:quizId,p_qr:qr});
    if(studentToken!==token||student?.course!==key)return;
    if(error||!data?.ok){msg($('#hwmsg'),error?.message||data?.message||'QR 인증 실패');return}
    msg($('#hwmsg'),`제${data.round}차 ${data.already?'이미 제출 완료되었습니다.':'과제물 제출 완료되었습니다.'}`,true);
    await renderMyRoundHomework();renderStudentScores();
  }catch(e){if(studentToken===token)msg($('#hwmsg'),e?.message||'서버 연결 오류입니다. QR을 다시 촬영하세요.')}
  finally{activeWriteOperations.delete(op)}
}
let pledgeReadSeq=0;
async function renderStudentPledge(){
  const pane=$('#pledgePane');if(!pane||!studentToken)return;const token=studentToken,seq=++pledgeReadSeq;
  if(isChinese(student.course)){pane.innerHTML='';return}
  pane.innerHTML='<div class="card">각서 확인 중…</div>';
  const {data,error}=await sb.rpc('lg_get_pledge',{p_token:token});
  if(seq!==pledgeReadSeq||studentToken!==token)return;
  if(error){pane.innerHTML=`<div class="card bad">${esc(error.message)}</div>`;return}
  if(!data?.ok){pane.innerHTML=`<div class="card bad">${esc(data?.message||'각서를 불러오지 못했습니다.')}</div>`;return}
  if(!data.available){pane.innerHTML='<div class="card"><h3 class="section-title">각서</h3><div class="muted">현재 학생에게 공개된 각서가 없습니다.</div></div>';return}
  if(data.signed){pane.innerHTML=`<div class="card"><h3 class="section-title">각서</h3><div class="pledgebox">${esc(data.content)}</div><button disabled style="margin-top:12px;width:100%;background:#15803d;border-color:#15803d;color:#fff;font-weight:700;opacity:1">제출 완료</button><div class="muted">버전 ${data.version} · 확인시각 ${new Date(data.confirmed_at).toLocaleString()}</div></div>`;return}
  pane.innerHTML=`<div class="card"><h3 class="section-title">각서</h3><div class="muted">내용을 읽은 뒤 아래에 손가락으로 직접 서명하고 확인 버튼을 누르세요. · 버전 ${data.version}</div><div class="pledgebox" style="margin-top:12px">${esc(data.content)}</div><label class="q" style="display:flex;gap:8px;align-items:flex-start"><input id="pledgeAgree" type="checkbox" style="width:auto;min-height:auto;margin-top:3px"> <span>위 내용을 모두 읽고 확인하였으며 이에 동의합니다.</span></label><div class="signature-wrap"><div class="muted" style="margin-bottom:6px">서명</div><canvas id="signaturePad" class="signature-pad" width="900" height="260"></canvas><div class="row" style="margin-top:8px"><button id="clearSignature">서명 지우기</button><button id="submitPledge" class="primary">서명 및 확인</button></div></div><div id="pledgeMsg" class="muted" style="margin-top:8px"></div></div>`;
  const canvas=$('#signaturePad'),ctx=canvas.getContext('2d');canvas.style.touchAction='none';canvas.style.userSelect='none';canvas.style.webkitUserSelect='none';ctx.lineWidth=5;ctx.lineCap='round';ctx.lineJoin='round';ctx.strokeStyle='#172033';let drawing=false,dirty=false,last=null,activeTouch=null;
  const point=e=>{const r=canvas.getBoundingClientRect();return {x:(e.clientX-r.left)*canvas.width/r.width,y:(e.clientY-r.top)*canvas.height/r.height}};
  const down=e=>{drawing=true;dirty=true;last=point(e);ctx.beginPath();ctx.arc(last.x,last.y,2.5,0,Math.PI*2);ctx.fillStyle='#172033';ctx.fill()};
  const move=e=>{if(!drawing)return;const q=point(e);ctx.beginPath();ctx.moveTo(last.x,last.y);ctx.lineTo(q.x,q.y);ctx.stroke();last=q};
  const stop=()=>{drawing=false;last=null;activeTouch=null};
  let touchUsed=false;
  canvas.addEventListener('touchstart',e=>{e.preventDefault();touchUsed=true;if(activeTouch!==null||!e.changedTouches.length)return;const t=e.changedTouches[0];activeTouch=t.identifier;down(t)},{passive:false});
  canvas.addEventListener('touchmove',e=>{e.preventDefault();for(let i=0;i<e.changedTouches.length;i++){const t=e.changedTouches[i];if(t.identifier===activeTouch)move(t)}},{passive:false});
  for(const name of ['touchend','touchcancel'])canvas.addEventListener(name,e=>{e.preventDefault();for(let i=0;i<e.changedTouches.length;i++)if(e.changedTouches[i].identifier===activeTouch)stop()},{passive:false});
  canvas.addEventListener('pointerdown',e=>{if(e.pointerType==='touch'||e.button!==0)return;e.preventDefault();down(e);try{canvas.setPointerCapture(e.pointerId)}catch{}});
  canvas.addEventListener('pointermove',e=>{if(e.pointerType!=='touch'&&drawing){e.preventDefault();move(e)}});
  for(const name of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(name,e=>{if(e.pointerType!=='touch'&&activeTouch===null)stop()});
  if(!window.PointerEvent){canvas.onmousedown=e=>{if(!touchUsed&&e.button===0){e.preventDefault();down(e)}};canvas.onmousemove=e=>{if(!touchUsed)move(e)};canvas.onmouseup=canvas.onmouseleave=()=>{if(!touchUsed)stop()}}
  $('#clearSignature').onclick=()=>{ctx.clearRect(0,0,canvas.width,canvas.height);dirty=false;clearMsg($('#pledgeMsg'))};
  const submit=$('#submitPledge'),clear=$('#clearSignature'),agree=$('#pledgeAgree'),status=$('#pledgeMsg');
  submit.style.background='#2563eb';submit.style.borderColor='#2563eb';
  submit.onclick=async()=>{if(submit.disabled)return;if(!agree.checked){msg(status,'각서 확인란에 체크하세요.');return}if(!dirty){msg(status,'서명란에 직접 서명하세요.');return}submit.disabled=true;clear.disabled=true;agree.disabled=true;canvas.style.pointerEvents='none';submit.textContent='저장 확인 중…';let confirmed=false;try{const sig=canvas.toDataURL('image/png');const {data:r,error:e}=await sb.rpc('lg_sign_pledge',{p_token:token,p_version:Number(data.version),p_signature_data:sig});if(e||!r?.ok)throw Error(r?.message||e?.message||'서명 저장 실패');const check=await sb.rpc('lg_get_pledge',{p_token:token});if(check.error||!check.data?.ok||!check.data.signed||Number(check.data.version)!==Number(data.version))throw Error('서버 저장 상태를 확인하지 못했습니다. 다시 확인하세요.');confirmed=true;if(studentToken!==token||!submit.isConnected)return;submit.textContent='제출 완료';submit.style.background='#15803d';submit.style.borderColor='#15803d';submit.style.opacity='1';msg(status,'서명 및 제출 완료 · 서버 저장 확인',true)}catch(e){if(submit.isConnected)msg(status,e?.message||'서명 저장 실패')}finally{if(!confirmed&&submit.isConnected){submit.disabled=false;clear.disabled=false;agree.disabled=false;canvas.style.pointerEvents='';submit.textContent='서명 및 확인'}}};

}
async function processPendingLinks(){
  const u=new URL(location.href);
  if(isChinese(student.course)){
    const qid=Number(u.searchParams.get('hwround')),qr=u.searchParams.get('roundqr');
    if(Number.isSafeInteger(qid)&&qid>0&&qr){switchStudentTab('homework');void renderStudentHomework();await claimRoundHomework(qid,qr);cleanQuery(['hwround','roundqr']);}
    else if(u.searchParams.has('homework_week')){switchStudentTab('homework');await renderStudentHomework();msg($('#hwmsg'),'기존 주차별 QR은 종료되었습니다. 교수자의 차수별 QR을 촬영하세요.');cleanQuery(['homework_week','code']);}
  }
  else {const tok=u.searchParams.get('hwtoken');if(tok){switchStudentTab('homework');void renderStudentHomework();const {data,error}=await sb.rpc('lg_claim_homework',{p_token:studentToken,p_qr_token:tok});if(error||!data?.ok)msg($('#hwmsg'),data?.message||error?.message||'QR 인증 실패');else{const confirmed=await refreshLargeHomework();msg($('#hwmsg'),confirmed?'과제 제출 완료 · 서버 저장 확인':'QR 인증 응답 수신 · 현황 확인을 다시 누르세요.',confirmed);renderStudentScores()}cleanQuery(['hwtoken']);}}
}
function cleanQuery(keys){const u=new URL(location.href);keys.forEach(k=>u.searchParams.delete(k));history.replaceState({},'',u.pathname+(u.search?u.search:''));}

let largeScoresRequest=0,largeScoresIdentity='',largeScoresHtml='',largeScoresNode=null;
async function renderStudentScores(){
  if(!studentToken)return;
  if(isChinese(student.course)){
    const token=studentToken,key=student.course,sem=student.semester_id,p=cPrefix(key),{data}=await sb.rpc(`${p}_get_student_summary`,{p_token:token});if(!data?.ok||studentToken!==token||student?.course!==key||Number(student?.semester_id)!==Number(sem))return;
    $('#scoresPane').innerHTML=`<div class="card"><h3 class="section-title">내 성적</h3><div class="grid g2"><div class="q"><div class="muted">${quizLabel(student.course)} → 중간</div><div class="score">${fmt(data.midterm)} / 30</div><div>${data.quiz_got}/${data.quiz_max}</div></div><div class="q"><div class="muted">출석</div><div class="score">${fmt(data.attendance,3)} / 20</div><div>결석 ${data.absent_periods} · 지각 ${data.late_periods} · 조퇴 ${data.early_periods} · 공결 ${data.excused_periods||0}</div></div><div class="q"><div class="muted">과제</div><div class="score">${fmt(data.homework_score)} / 20</div><div>${data.homework_done}/${data.homework_total}</div></div><div class="q"><div class="muted">기말고사</div><div class="score">${fmt(data.final_score)} / 30</div><div>원점수 ${data.final_raw}/${data.final_max||20}</div></div></div><div class="q"><div class="muted">현재 총점</div><div class="score">${fmt(data.total)} / 100</div></div></div>`;
  } else {
    const token=studentToken,key=student.course,sem=student.semester_id,pane=$('#scoresPane'),seq=++largeScoresRequest;
    if(!pane)return;
    const identity=String(token)+':'+key+':'+sem;
    if(largeScoresIdentity!==identity){largeScoresIdentity=identity;largeScoresHtml='';pane.innerHTML='<div class="card muted">성적 확인 중…</div>';}
    const valid=()=>seq===largeScoresRequest&&studentToken===token&&student?.course===key&&Number(student?.semester_id)===Number(sem)&&$('#scoresPane')===pane;
    let response;
    try{response=await sb.rpc('lg_get_student_summary',{p_token:token});}catch(e){response={error:e};}
    if(!valid())return;
    if(response?.error||!response?.data?.ok){largeScoresHtml='';pane.innerHTML='<div class="card bad">성적 확인 실패 · 잠시 후 다시 확인합니다.</div>';return;}
    const data=response.data,published=data.results_published===true;
    const html=`<div class="card"><h3 class="section-title">내 성적</h3><div class="grid g2"><div class="q"><div class="muted">중간발표</div><div class="score">${fmt(data.midterm)} / 30</div></div><div class="q"><div class="muted">출석</div><div class="score">${fmt(data.attendance,3)} / 20</div><div>결석 ${data.absent_periods} · 지각 ${data.late_periods} · 조퇴 ${data.early_periods} · 공결 ${data.excused_periods||0}</div></div><div class="q"><div class="muted">기말 과제</div><div class="score">${fmt(data.homework_score)} / 20</div></div><div class="q"><div class="muted">논술형 기말</div><div class="score">${published?fmt(data.final_score)+' / 30':'비공개'}</div><div>${data.final_submitted?'제출 완료':'미제출'} · ${published?'최종 승인 완료':'교수자 최종 승인 대기'}</div></div></div><div class="q"><div class="muted">최종 총점</div><div class="score">${published?fmt(data.total)+' / 100':'교수자 최종 승인 후 공개'}</div></div></div>`;
    if(largeScoresHtml!==html||pane.firstElementChild!==largeScoresNode){pane.innerHTML=html;largeScoresHtml=html;largeScoresNode=pane.firstElementChild;}
  }
}

// ---------------- 교수자 ----------------
async function tryRestoreTeacher(){if(!sb)return;const {data}=await sb.auth.getSession();if(data?.session)openTeacherApp();}
function resetTeacherPasswordForm(){for(const id of ['tpassword','currentTeacherPassword','newTeacherPassword','confirmTeacherPassword']){const el=document.getElementById(id);if(el){el.value='';el.type='password'}}document.querySelectorAll('[data-password-eye]').forEach(b=>{b.setAttribute('aria-pressed','false');b.setAttribute('aria-label','비밀번호 표시')});}
document.querySelectorAll('[data-password-eye]').forEach(b=>{b.onclick=()=>{const el=document.getElementById(b.dataset.passwordEye);const show=el.type==='password';el.type=show?'text':'password';b.setAttribute('aria-pressed',String(show));b.setAttribute('aria-label',show?'비밀번호 숨기기':'비밀번호 표시')}});
$('#openTeacherPassword').onclick=()=>{resetTeacherPasswordForm();$('#teacherPasswordMsg').textContent='';$('#teacherPasswordPanel').classList.remove('hidden');$('#currentTeacherPassword').focus()};
$('#cancelTeacherPassword').onclick=()=>{resetTeacherPasswordForm();$('#teacherPasswordPanel').classList.add('hidden')};
$('#teacherPasswordForm').onsubmit=async(e)=>{e.preventDefault();const btn=$('#saveTeacherPassword'),status=$('#teacherPasswordMsg');if(btn.disabled)return;const current=$('#currentTeacherPassword').value,next=$('#newTeacherPassword').value,again=$('#confirmTeacherPassword').value;if(!current||next.length<8||next!==again||current===next){msg(status,'현재 비밀번호와 서로 일치하는 새 비밀번호(8자 이상)를 입력하세요. 기존 비밀번호와 달라야 합니다.');return}btn.disabled=true;$('#cancelTeacherPassword').disabled=true;try{const {data,error}=await sb.auth.getUser();if(error||!data?.user?.email)throw Error('로그인 상태를 확인할 수 없습니다.');const email=data.user.email;const verify=await sb.auth.signInWithPassword({email,password:current});if(verify.error){msg(status,'현재 비밀번호를 확인하세요.');return}const changed=await sb.auth.updateUser({password:next});if(changed.error){msg(status,'비밀번호 변경 실패: '+changed.error.message);return}resetTeacherPasswordForm();$('#tpassword').value='';msg(status,'비밀번호가 변경되었습니다. 다음 로그인부터 새 비밀번호를 사용하세요.',true)}catch(e){msg(status,'비밀번호 변경 상태를 확인하지 못했습니다. 다시 로그인하여 확인하세요.')}finally{btn.disabled=false;$('#cancelTeacherPassword').disabled=false}};
$('#teacherLoginBtn').onclick=async()=>{if(!sb)return;const email=$('#temail').value.trim(),password=$('#tpassword').value;const {error}=await sb.auth.signInWithPassword({email,password});if(error){msg($('#teacherMsg'),error.message);return}resetTeacherPasswordForm();openTeacherApp()};
$('#teacherLogoutBtn').onclick=async()=>{closeGradeOriginalAnswer();clearInterval(homeworkQrTimer);homeworkQrTimer=null;resetTeacherPasswordForm();$('#teacherPasswordPanel').classList.add('hidden');$('#tpassword').value='';$('#tpassword').type='password';await sb.auth.signOut();$('#teacherApp').classList.add('hidden');$('#teacherLogin').classList.remove('hidden')};
async function openTeacherApp(){$('#teacherLogin').classList.add('hidden');$('#teacherApp').classList.remove('hidden');await loadSemesters();applyTeacherCourseTabs();renderTeacherTab(currentTeacherTab)}
async function loadSemesters(){const {data,error}=await sb.from('c1_semesters').select('*').order('id',{ascending:false});if(error){alert(error.message);return}semesters=data||[];const active=semesters.find(x=>x.is_active);if(!teacherSemesterId||!semesters.some(x=>Number(x.id)===Number(teacherSemesterId)))teacherSemesterId=active?.id||semesters[0]?.id||null;$('#semesterSelect').innerHTML=semesters.map(s=>`<option value="${s.id}" ${Number(s.id)===Number(teacherSemesterId)?'selected':''}>${esc(s.name)}${s.is_active?' ★':''}</option>`).join('');updateSemesterBadge();await loadTeacherCourseNames()}
function updateSemesterBadge(){const sem=selectedSemester();$('#semesterBadge').textContent=sem?(sem.is_active?'현재 학생용 활성 학기':'과거/비활성 학기'):''}
$('#semesterSelect').onchange=async()=>{closeGradeOriginalAnswer();teacherSemesterId=Number($('#semesterSelect').value);updateSemesterBadge();await loadTeacherCourseNames();renderTeacherTab(currentTeacherTab)};
$('#teacherCourseSelect').onchange=async()=>{closeGradeOriginalAnswer();teacherCourse=$('#teacherCourseSelect').value;clearInterval(homeworkQrTimer);homeworkQrTimer=null;await loadTeacherCourseNames();applyTeacherCourseTabs();if((isChinese(teacherCourse)&&(currentTeacherTab==='midterm'||currentTeacherTab==='pledge'))||(!isChinese(teacherCourse)&&currentTeacherTab==='quiz'))currentTeacherTab='semester';switchTeacherPane(currentTeacherTab);renderTeacherTab(currentTeacherTab)};
async function loadTeacherCourseNames(){
  const sem=selectedSemester();if(!sem)return;
  courseNames.chinese1='중국어1';courseNames.chinese2='한자와 중국어';courseNames.large1='대형1';courseNames.large2='대형2';
  courseWeek1Dates={chinese1:'',chinese2:'',large1:'',large2:''};
  const [smr,lgr]=await Promise.all([
    sb.from('sm_course_settings').select('slot,display_name,week1_date').eq('semester_id',sem.id),
    sb.from('lg_course_settings').select('slot,display_name,week1_date').eq('semester_id',sem.id)
  ]);
  (smr.data||[]).forEach(x=>{
    if(x.slot==='small1'){courseNames.chinese1=x.display_name;courseWeek1Dates.chinese1=x.week1_date||''}
    if(x.slot==='small2'){courseNames.chinese2=courseNameFor('chinese2',x.display_name);courseWeek1Dates.chinese2=x.week1_date||''}
  });
  (lgr.data||[]).forEach(x=>{
    if(x.slot==='large1'||x.slot==='large2'){courseNames[x.slot]=x.display_name;courseWeek1Dates[x.slot]=x.week1_date||''}
  });
  const sel=$('#teacherCourseSelect');
  [...sel.options].forEach(o=>{o.textContent=courseDisplayText(o.value)});
}
function applyTeacherCourseTabs(){$('#tQuizTab').textContent=quizLabel(teacherCourse);$('#tQuizTab').classList.toggle('hidden',!isChinese(teacherCourse));$('#tMidtermTab').classList.toggle('hidden',isChinese(teacherCourse));$('#tPledgeTab').classList.toggle('hidden',isChinese(teacherCourse))}
function switchTeacherPane(tab){$$('#ttabs button').forEach(x=>x.classList.toggle('active',x.dataset.tab===tab));$$('.tpane').forEach(x=>x.classList.add('hidden'));const p=$('#t'+tab);if(p)p.classList.remove('hidden')}
$$('#ttabs button').forEach(b=>b.onclick=()=>{currentTeacherTab=b.dataset.tab;clearInterval(homeworkQrTimer);homeworkQrTimer=null;switchTeacherPane(currentTeacherTab);renderTeacherTab(currentTeacherTab)});
function renderTeacherTab(tab){if(!selectedSemester())return;const map={semester:renderTeacherSemester,qr:renderTeacherQR,attendance:renderTeacherAttendance,quiz:renderTeacherQuiz,midterm:(typeof renderTeacherMidterm === "function" ? renderTeacherMidterm : function(){const pane=$("#tmidterm");if(pane)pane.innerHTML=`<div class="card bad">중간고사 관리 기능이 현재 코드에서 누락되어 있습니다. 기존 데이터를 삭제하거나 변경하지 않았습니다.</div>`;}),final:renderTeacherFinal,homework:renderTeacherHomework,pledge:renderTeacherPledge,grades:renderTeacherGrades};if(!map[tab])return;try{const r=map[tab]();if(r&&typeof r.catch==='function')r.catch(e=>{console.error(e);const pane=$('#t'+tab);if(pane)pane.innerHTML=`<div class="card bad"><b>화면을 불러오지 못했습니다.</b><br>${esc(e?.message||String(e))}</div>`})}catch(e){console.error(e);const pane=$('#t'+tab);if(pane)pane.innerHTML=`<div class="card bad"><b>화면을 불러오지 못했습니다.</b><br>${esc(e?.message||String(e))}</div>`}}

async function getRoster(){
  const sem=selectedSemester();
  if(isChinese(teacherCourse)){
    const p=cPrefix(teacherCourse);
    const {data,error}=await sb.from(`${p}_students`).select('id,login_no,student_no,name').eq('semester_id',sem.id).order('login_no');
    return {data:data||[],error};
  }
  const {data,error}=await sb.from('lg_students').select('id,login_no,student_no,name,group_no').eq('semester_id',sem.id).eq('slot',course(teacherCourse).slot).order('login_no');
  return {data:data||[],error};
}

function parseRosterText(text){
  const out=[];
  for(const raw of text.split(/\r?\n/)){
    const line=raw.trim();if(!line)continue;
    if(/학번/.test(line)&&/이름/.test(line))continue;
    let student_no='',name='';
    const parts=line.split(/[\t,]/).map(x=>x.trim().replace(/^"|"$/g,'')).filter(Boolean);
    if(parts.length>=2){
      const idx=parts.findIndex(x=>/^\d{7,12}$/.test(x));
      if(idx>=0&&idx<parts.length-1){
        student_no=parts[idx];
        name=parts.slice(idx+1).join(' ').trim();
      }
    }
    if(!student_no){
      const m=line.match(/^\s*(\d{7,12})\s+(.+?)\s*$/);
      if(m){student_no=m[1];name=m[2].trim()}
    }
    if(student_no&&name)out.push({student_no,name});
  }
  return out;
}

async function renderTeacherSemester(){
  const pane=$('#tsemester'),sem=selectedSemester(),{data:roster,error}=await getRoster();
  if(error){pane.innerHTML=`<div class="card bad">${esc(error.message)}</div>`;return}

  const courseNameBlock=`<div class="card"><h3 class="section-title">${esc(course(teacherCourse).label)} 과목 정보</h3><div class="grid g2"><label>이번 학기 과목명<input id="courseDisplayName" value="${esc(courseLabel(teacherCourse))}"></label><div style="display:flex;align-items:end"><button id="saveCourseName" class="primary">과목명 저장</button></div><label>1주차 수업 시작 날짜<input id="courseWeek1Date" type="date" value="${esc(courseWeek1Dates[teacherCourse]||'')}"></label><div style="display:flex;align-items:end"><button id="saveWeek1Date">1주차 날짜 저장</button></div></div><div class="muted" style="margin-top:8px">과목마다 실제 1주차 수업 날짜를 한 번 입력해 두면, 공결 자료에 <b>날짜</b>만 있어도 7일 간격으로 해당 주차를 자동 계산합니다. 파일에 주차가 직접 적혀 있으면 그 주차를 우선합니다.</div><div id="week1DateMsg" class="muted" style="margin-top:6px"></div></div>`;

  pane.innerHTML=`<div class="card"><div class="row"><div><h3 class="section-title">학기 관리</h3><div class="muted">새 학기를 만들면 소형1·소형2·대형1·대형2가 같은 학기 아래 자동 준비됩니다.</div></div><button id="makeActive" ${sem.is_active?'disabled':''}>${sem.is_active?'현재 활성 학기':'이 학기를 학생용으로 활성화'}</button></div><div class="grid g2" style="margin-top:12px"><label>새 학기 이름<input id="newSemesterName" placeholder="예: 2027-1학기"></label><div style="display:flex;align-items:end"><button id="createSemester" class="primary">새 학기 만들기</button></div></div><div id="semesterMsg" class="muted" style="margin-top:8px"></div></div>
  ${courseNameBlock}
  <div class="card"><div class="row"><div><h3 class="section-title">${esc(courseDisplayText(teacherCourse))} 학생 명단</h3><div class="muted">현재 ${roster.length}명 · 학생 로그인은 <b>학번 + 이름</b>을 사용합니다.</div></div><input id="rosterSearch" style="max-width:280px" placeholder="번호·학번·이름 검색"></div><div id="rosterTable" style="margin-top:10px"></div></div>
  <div class="card"><h3 class="section-title">명단 전체 입력/교체</h3><div class="notice">앞으로 명단은 <b>학번 + 이름</b>으로 입력하세요. 예: <b>202600018,이시은</b>. 2주차 이후 학생 활동 기록이 생기면 안전을 위해 전체교체가 차단됩니다.</div><textarea id="rosterPaste" placeholder="202600018,이시은\n202200002,금성현\n\nCSV의 '고유번호,학번,이름' 형식도 읽을 수 있습니다."></textarea><div class="row"><label style="max-width:340px">TXT/CSV 불러오기<input id="rosterFile" type="file" accept=".txt,.csv,text/plain,text/csv"></label><button id="replaceRoster" class="primary">명단 전체교체</button></div><div id="rosterMsg" class="muted" style="margin-top:8px"></div></div>
  <div class="card"><h3 class="section-title">학생 한 명 추가</h3><div class="grid g3"><label>학번<input id="addStudentNo" inputmode="numeric" placeholder="예: 202600018"></label><label>이름<input id="addName"></label><div style="display:flex;align-items:end"><button id="addStudent" class="primary">학생 추가</button></div></div></div>`;

  const draw=()=>{
    const q=$('#rosterSearch').value.trim();
    const arr=roster.filter(s=>!q||String(s.student_no||'').includes(q)||s.name.includes(q)||(!isChinese(teacherCourse)&&String(s.group_no??'').includes(q)));
    const large=!isChinese(teacherCourse);
    $('#rosterTable').innerHTML=`<div class="tablewrap"><table style="min-width:${large?'690':'580'}px"><thead><tr><th>학번</th><th class="left">이름</th>${large?'<th>조</th>':''}<th>수정</th><th>삭제</th></tr></thead><tbody>${arr.map(s=>`<tr><td><input data-studentno-id="${s.id}" value="${esc(s.student_no||'')}" inputmode="numeric" style="min-width:120px"></td><td class="left"><input data-name-id="${s.id}" value="${esc(s.name)}"></td>${large?`<td><input data-group-id="${s.id}" type="number" min="1" max="99" step="1" value="${s.group_no??''}" placeholder="조" style="max-width:90px"></td>`:''}<td><button class="smallbtn" data-save-student="${s.id}">${large?'학번·이름·조 저장':'학번·이름 저장'}</button></td><td><button class="smallbtn danger" data-delete-student="${s.id}">삭제</button></td></tr>`).join('')}</tbody></table></div>`;

    $('#rosterTable').querySelectorAll('[data-save-student]').forEach(b=>b.onclick=async()=>{
      const id=Number(b.dataset.saveStudent),student_no=$(`[data-studentno-id="${id}"]`).value.trim(),name=$(`[data-name-id="${id}"]`).value.trim();
      if(!student_no||!name){alert('학번과 이름을 입력하세요.');return}
      let r;
      if(isChinese(teacherCourse))r=await sb.from(`${cPrefix(teacherCourse)}_students`).update({student_no,name}).eq('id',id);
      else{
        const raw=$(`[data-group-id="${id}"]`).value.trim();let group_no=null;
        if(raw!==''){group_no=Number(raw);if(!Number.isInteger(group_no)||group_no<1||group_no>99){alert('조 번호는 1~99 사이의 숫자로 입력하세요.');return}}
        r=await sb.from('lg_students').update({student_no,name,group_no}).eq('id',id);
      }
      if(r.error)alert(r.error.message);else renderTeacherSemester();
    });

    $('#rosterTable').querySelectorAll('[data-delete-student]').forEach(b=>b.onclick=async()=>{
      if(!confirm('이 학생을 삭제할까요? 기록이 있으면 삭제되지 않습니다.'))return;
      const id=Number(b.dataset.deleteStudent),rpc=isChinese(teacherCourse)?`${cPrefix(teacherCourse)}_delete_student`:'lg_delete_student';
      const {error}=await sb.rpc(rpc,{p_student_id:id});
      if(error)alert(error.message);else renderTeacherSemester();
    });
  };
  $('#rosterSearch').oninput=draw;draw();

  $('#createSemester').onclick=async()=>{
    const name=$('#newSemesterName').value.trim();if(!name){msg($('#semesterMsg'),'새 학기 이름을 입력하세요.');return}
    const {data,error}=await sb.rpc('c1_create_semester',{p_name:name,p_make_active:false});
    if(error||!data?.ok){msg($('#semesterMsg'),error?.message||data?.message||'새 학기 생성 실패');return}const named=await sb.rpc('sm_set_course_name',{p_semester_id:data.id,p_slot:'small2',p_display_name:course('chinese2').defaultName});await loadSemesters();await renderTeacherSemester();msg($('#semesterMsg'),named.error||!named.data?.ok?'새 학기는 생성됐지만 소형2 과목명 저장 확인에 실패했습니다. 과목명 저장 메뉴에서 확인하세요.':'새 학기를 만들었습니다.',!named.error&&!!named.data?.ok)
  };

  $('#makeActive').onclick=async()=>{
    if(!confirm(`${sem.name}을 학생용 활성 학기로 바꿀까요? 기존 학생 로그인 세션은 종료됩니다.`))return;
    const {error}=await sb.rpc('c1_set_active_semester',{p_semester_id:sem.id});
    if(error)alert(error.message);else{await loadSemesters();renderTeacherSemester();loadPublicInfo()}
  };

  $('#saveCourseName').onclick=async()=>{
    const nm=$('#courseDisplayName').value.trim()||course(teacherCourse).defaultName;
    let r;
    if(isChinese(teacherCourse))r=await sb.rpc('sm_set_course_name',{p_semester_id:sem.id,p_slot:course(teacherCourse).slot,p_display_name:nm});
    else r=await sb.rpc('lg_set_course_name',{p_semester_id:sem.id,p_slot:course(teacherCourse).slot,p_display_name:nm});
    if(r.error||r.data?.ok===false)alert(r.data?.message||r.error?.message||'과목명 저장 실패');
    else{courseNames[teacherCourse]=r.data?.display_name||nm||course(teacherCourse).defaultName;await loadTeacherCourseNames();renderTeacherSemester();if(sem.is_active)loadPublicInfo()}
  };

  $('#saveWeek1Date').onclick=async()=>{
    const d=$('#courseWeek1Date').value||null;
    const table=isChinese(teacherCourse)?'sm_course_settings':'lg_course_settings';
    const slot=course(teacherCourse).slot;
    const {error}=await sb.from(table).update({week1_date:d}).eq('semester_id',sem.id).eq('slot',slot);
    if(error){msg($('#week1DateMsg'),error.message);return}
    courseWeek1Dates[teacherCourse]=d||'';
    msg($('#week1DateMsg'),d?`1주차 시작 날짜를 ${d}로 저장했습니다.`:'1주차 시작 날짜를 비웠습니다.',true);
  };

  $('#rosterFile').onchange=async e=>{const f=e.target.files?.[0];if(f)$('#rosterPaste').value=await f.text()};

  $('#replaceRoster').onclick=async()=>{
    const rows=parseRosterText($('#rosterPaste').value);
    if(!rows.length){msg($('#rosterMsg'),'학번과 이름을 읽을 수 없습니다. 예: 202600018,이시은');return}
    if(!confirm(`${rows.length}명으로 전체교체할까요?`))return;
    const p_student_nos=rows.map(x=>x.student_no),p_names=rows.map(x=>x.name);
    let r;
    if(isChinese(teacherCourse))r=await sb.rpc(`${cPrefix(teacherCourse)}_replace_roster_v2`,{p_semester_id:sem.id,p_student_nos,p_names});
    else r=await sb.rpc('lg_replace_roster_v2',{p_semester_id:sem.id,p_slot:course(teacherCourse).slot,p_student_nos,p_names});
    if(r.error||!r.data?.ok){msg($('#rosterMsg'),r.data?.message||r.error?.message||'명단 교체 실패');return}
    msg($('#rosterMsg'),`${r.data.count}명으로 저장했습니다.`,true);renderTeacherSemester();
  };

  $('#addStudent').onclick=async()=>{
    const student_no=$('#addStudentNo').value.trim(),name=$('#addName').value.trim();
    if(!student_no||!name)return alert('학번과 이름을 입력하세요.');
    let r;
    if(isChinese(teacherCourse))r=await sb.rpc(`${cPrefix(teacherCourse)}_add_student_v2`,{p_semester_id:sem.id,p_student_no:student_no,p_name:name});
    else r=await sb.rpc('lg_add_student_v2',{p_semester_id:sem.id,p_slot:course(teacherCourse).slot,p_student_no:student_no,p_name:name});
    if(r.error||!r.data?.ok)alert(r.data?.message||r.error?.message||'학생 추가 실패');else renderTeacherSemester();
  };
}

// 학생용 입장 QR은 (학기,과목)마다 별도로 발급한다. 학생에게는 학기 선택권이 없다.
async function makeSemesterStudentUrl(semesterId,courseKey){
  const cacheKey=`${semesterId}:${courseKey}`;
  if(!teacherEntryUrlPromises.has(cacheKey)){
    teacherEntryUrlPromises.set(cacheKey,sb.rpc('sm_teacher_get_student_entry_qr',{p_semester_id:semesterId,p_course_key:courseKey}).then(({data,error})=>{
      if(error||!data?.ok||!data.entry_code)throw new Error(data?.message||error?.message||'학생 접속 QR 생성 실패');
      return data.entry_code;
    }).catch(e=>{teacherEntryUrlPromises.delete(cacheKey);throw e}));
  }
  const code=await teacherEntryUrlPromises.get(cacheKey);
  const url=baseUrl();url.searchParams.set('entry',code);return url;
}
async function renderTeacherQR(){
  const pane=$('#tqr'),sem=selectedSemester(),key=teacherCourse;
  pane.innerHTML=`<div class="card"><h3 class="section-title">${esc(courseLabel(key))} 학생접속 QR · ${esc(sem.name)}</h3><div class="muted">학생이 이 QR을 찍으면 ${esc(sem.name)} · ${esc(courseLabel(key))}로 자동 접속합니다. 학생은 학기를 선택할 수 없습니다. 실제 학기의 활성 상태는 변경되지 않습니다.</div><div id="studentQR" class="qrbox" style="margin-top:12px">QR 생성 중…</div><div id="studentQRLink" class="muted" style="word-break:break-all;margin-top:8px"></div></div>`;
  try{
    const url=await makeSemesterStudentUrl(sem.id,key);
    if(!$('#studentQR')||Number(selectedSemester()?.id)!==Number(sem.id)||teacherCourse!==key)return;
    $('#studentQR').innerHTML='';
    new QRCode($('#studentQR'),{text:url.href,width:220,height:220});
    $('#studentQRLink').textContent=url.href;
  }catch(e){if($('#studentQR'))$('#studentQR').innerHTML=`<span class="bad">${esc(e?.message||'QR 생성 실패')}</span>`;}
}


let _xlsxLoaderPromise=null;
async function ensureXlsxLib(){
  if(window.XLSX)return window.XLSX;
  if(_xlsxLoaderPromise)return _xlsxLoaderPromise;
  _xlsxLoaderPromise=new Promise((resolve,reject)=>{
    const trySrc=(src,fallback)=>{
      const s=document.createElement('script');s.src=src;s.async=true;
      s.onload=()=>window.XLSX?resolve(window.XLSX):(fallback?trySrc(fallback,null):reject(new Error('엑셀 읽기 모듈을 불러오지 못했습니다.')));
      s.onerror=()=>fallback?trySrc(fallback,null):reject(new Error('엑셀 읽기 모듈을 불러오지 못했습니다.'));
      document.head.appendChild(s);
    };
    trySrc('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js','https://unpkg.com/xlsx@0.18.5/dist/xlsx.full.min.js');
  });
  return _xlsxLoaderPromise;
}
function normExcuseHeader(v){return String(v??'').trim().toLowerCase().replace(/[\s_\-()\[\]{}/\\·ㆍ:：,，.]/g,'')}
function parseExcuseWeek(v,def){const m=String(v??'').match(/(?:^|\D)(1[0-5]|[1-9])(?:\D|$)/);return m?Number(m[1]):Number(def)}
function parseExcuseDate(v){
  const s=String(v??'').trim();if(!s)return'';
  let m=s.match(/(20\d{2})\s*[년.\/-]\s*(\d{1,2})\s*[월.\/-]\s*(\d{1,2})/);
  if(!m)m=s.match(/^(20\d{2})(\d{2})(\d{2})$/);
  if(m){
    const y=Number(m[1]),mo=Number(m[2]),d=Number(m[3]);
    const dt=new Date(Date.UTC(y,mo-1,d));
    if(dt.getUTCFullYear()===y&&dt.getUTCMonth()===mo-1&&dt.getUTCDate()===d)return`${y}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
  }
  const dt=new Date(s);
  if(!Number.isNaN(dt.getTime()))return`${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}`;
  return'';
}
function excuseWeekFromDate(dateStr,week1Date){
  const d=parseExcuseDate(dateStr),w1=parseExcuseDate(week1Date);
  if(!d||!w1)return null;
  const a=new Date(`${d}T00:00:00Z`),b=new Date(`${w1}T00:00:00Z`);
  const diff=Math.floor((a-b)/86400000);
  return Math.floor(diff/7)+1;
}
function parseExcusePeriods(v,defaults=[1,2,3]){
  const s=String(v??'').trim();if(!s)return [...defaults];
  if(/전체|전교시|모두|all/i.test(s))return [1,2,3];
  const nums=[...new Set((s.match(/[123]/g)||[]).map(Number))];return nums.length?nums:[...defaults];
}
async function readExcuseFileRows(file){
  const name=(file?.name||'').toLowerCase();
  if(/\.(xlsx|xls)$/.test(name)){
    const XLSX=await ensureXlsxLib(),buf=await file.arrayBuffer(),wb=XLSX.read(buf,{type:'array'}),ws=wb.Sheets[wb.SheetNames[0]];
    return XLSX.utils.sheet_to_json(ws,{header:1,defval:'',raw:false,blankrows:false});
  }
  const text=await file.text();
  return text.split(/\r?\n/).filter(x=>x.trim()).map(line=>{
    if(line.includes('\t'))return line.split('\t').map(x=>x.trim().replace(/^"|"$/g,''));
    return line.split(',').map(x=>x.trim().replace(/^"|"$/g,''));
  });
}

function normCourseName(v){
  return String(v??'').trim().toLowerCase()
    .replace(/[(){}\[\]<>〈〉《》「」『』"'’‘“”·ㆍ:：,，./\\\-_\s]/g,'');
}
function resolveExcuseCourse(raw){
  const q=normCourseName(raw);
  if(!q)return null;
  const defs=[
    {key:'chinese1',slot:'small1',fixed:['소형1','중국어1','small1','chinese1'],name:courseNames.chinese1},
    {key:'chinese2',slot:'small2',fixed:['소형2','중국어2','한자와 중국어','small2','chinese2'],name:courseNames.chinese2},
    {key:'large1',slot:'large1',fixed:['대형1','large1'],name:courseNames.large1},
    {key:'large2',slot:'large2',fixed:['대형2','large2'],name:courseNames.large2}
  ];
  const matches=[];
  for(const d of defs){
    const aliases=[d.name,...d.fixed].map(normCourseName).filter(Boolean);
    let score=0;
    for(const a of aliases){
      if(q===a)score=Math.max(score,1000+a.length);
      else if(q.includes(a)||a.includes(q))score=Math.max(score,100+a.length);
    }
    if(score)matches.push({...d,score});
  }
  matches.sort((a,b)=>b.score-a.score);
  if(!matches.length)return null;
  if(matches.length>1&&matches[0].score===matches[1].score)return null;
  return matches[0];
}
async function loadAllExcuseCourseContexts(sem){
  const [c1,c2,lg]=await Promise.all([
    sb.from('c1_students').select('id,student_no,name').eq('semester_id',sem.id).order('student_no'),
    sb.from('c2_students').select('id,student_no,name').eq('semester_id',sem.id).order('student_no'),
    sb.from('lg_students').select('id,student_no,name,slot').eq('semester_id',sem.id).order('student_no')
  ]);
  return {
    chinese1:{key:'chinese1',slot:'small1',label:courseNames.chinese1||'중국어1',week1:courseWeek1Dates.chinese1||'',roster:c1.data||[]},
    chinese2:{key:'chinese2',slot:'small2',label:courseNames.chinese2||'한자와 중국어',week1:courseWeek1Dates.chinese2||'',roster:c2.data||[]},
    large1:{key:'large1',slot:'large1',label:courseNames.large1||'대형1',week1:courseWeek1Dates.large1||'',roster:(lg.data||[]).filter(x=>x.slot==='large1')},
    large2:{key:'large2',slot:'large2',label:courseNames.large2||'대형2',week1:courseWeek1Dates.large2||'',roster:(lg.data||[]).filter(x=>x.slot==='large2')}
  };
}
function buildUnifiedExcusePreview(rows,contexts,defaultWeek,defaultPeriods){
  const aliases={
    course:['과목','과목명','교과목','교과목명','강의','강의명','수업','수업명','강좌','강좌명','course','coursename','subject'],
    no:['학번','학생번호','studentno','studentnumber','studentid'],
    name:['이름','성명','학생명','name'],
    week:['주차','week','수업주차'],
    date:['공결일','공결일자','결석일','결석일자','수업일','수업일자','수업일자교시','해당일','대상일','날짜','일자','date'],
    period:['교시','period','시간','수업교시'],
    decision:['승인','승인여부','처리상태','상태','결과','인정여부'],
    requestStart:['시작일자','공결시작일','공결시작일자'],
    requestEnd:['종료일자','공결종료일','공결종료일자']
  };
  const normAliases=k=>aliases[k].map(normExcuseHeader);
  let headerAt=-1,cols={};
  for(let r=0;r<Math.min(rows.length,15);r++){
    const h=(rows[r]||[]).map(normExcuseHeader);
    const find=k=>h.findIndex(x=>normAliases(k).includes(x));
    const no=find('no'),nm=find('name'),co=find('course');
    if(no>=0||nm>=0||co>=0){
      const dateCol=find('date');
      let periodCol=find('period'),officialPeriod=false;
      // 인천대 공결 엑셀은 '수업일자/교시' 다음 열에 4·5·6교시가 들어가지만
      // 그 다음 열의 머리글이 비어 있습니다. 이 형식을 자동 인식합니다.
      if(periodCol<0&&dateCol>=0&&dateCol+1<(rows[r]||[]).length){
        const sample=rows.slice(r+1,Math.min(rows.length,r+10))
          .map(rr=>String((rr||[])[dateCol+1]??'').trim())
          .filter(Boolean);
        if(sample.some(v=>/^[456]$/.test(v))){periodCol=dateCol+1;officialPeriod=true}
      }
      headerAt=r;cols={course:co,no,name:nm,week:find('week'),date:dateCol,period:periodCol,decision:find('decision'),requestStart:find('requestStart'),requestEnd:find('requestEnd'),officialPeriod};
      break;
    }
  }

  const courseMaps={};
  for(const [k,ctx] of Object.entries(contexts)){
    const byNo=new Map((ctx.roster||[]).filter(x=>x.student_no).map(x=>[String(x.student_no).trim().replace(/\.0$/,''),x]));
    const byName=new Map();
    (ctx.roster||[]).forEach(x=>{
      const n=String(x.name||'').trim();if(!n)return;
      const a=byName.get(n)||[];a.push(x);byName.set(n,a);
    });
    courseMaps[k]={byNo,byName};
  }

  const out=[],unmatched=[];const seen=new Set();
  const start=headerAt>=0?headerAt+1:0;

  for(let ri=start;ri<rows.length;ri++){
    const row=rows[ri]||[];if(!row.some(x=>String(x).trim()))continue;
    const cells=row.map(x=>String(x??'').trim());
    // 학교 공결 엑셀 맨 아래 '총건수 : [n]' 같은 합계 행은 학생 자료가 아닙니다.
    if(cells.some(x=>/^총\s*건수\s*:/i.test(x)))continue;

    let rawCourse='',no='',nm='',week=Number(defaultWeek),periods=[...defaultPeriods],decision='',date='',requestStart='',requestEnd='',weekSource='현재 선택 주차';

    if(headerAt>=0){
      if(cols.course>=0)rawCourse=String(row[cols.course]??'').trim();
      if(cols.no>=0)no=String(row[cols.no]??'').trim().replace(/\.0$/,'');
      if(cols.name>=0)nm=String(row[cols.name]??'').trim();
      if(cols.period>=0){
        if(cols.officialPeriod){
          const n=Number(String(row[cols.period]??'').trim());
          periods=(n>=4&&n<=6)?[n-3]:parseExcusePeriods(row[cols.period],defaultPeriods);
        }else periods=parseExcusePeriods(row[cols.period],defaultPeriods);
      }
      if(cols.decision>=0)decision=String(row[cols.decision]??'').trim();
      if(cols.date>=0)date=parseExcuseDate(row[cols.date]);
      if(cols.requestStart>=0)requestStart=parseExcuseDate(row[cols.requestStart]);
      if(cols.requestEnd>=0)requestEnd=parseExcuseDate(row[cols.requestEnd]);

      if(!rawCourse){
        const cands=cells.map(resolveExcuseCourse).filter(Boolean);
        if(cands.length){
          const keys=[...new Set(cands.map(x=>x.key))];
          if(keys.length===1)rawCourse=cells.find(x=>resolveExcuseCourse(x)?.key===keys[0])||'';
        }
      }
    }else{
      const ci=cells.findIndex(x=>resolveExcuseCourse(x));
      if(ci>=0)rawCourse=cells[ci];
      const ni=cells.findIndex(x=>/^\d{7,12}(?:\.0)?$/.test(x));
      if(ni>=0){no=cells[ni].replace(/\.0$/,'');nm=cells[ni+1]||cells.find((x,i)=>i!==ni&&/[가-힣]{2,}/.test(x))||''}
      else nm=cells.find(x=>/[가-힣]{2,}/.test(x)&&!resolveExcuseCourse(x))||'';
      date=cells.map(parseExcuseDate).find(Boolean)||'';
    }

    if(decision&&/(반려|불인정|거절|취소|reject|denied?)/i.test(decision))continue;

    const resolved=resolveExcuseCourse(rawCourse);
    if(!resolved){
      unmatched.push({row:ri+1,course:rawCourse,student_no:no,name:nm,reason:rawCourse?'과목명 판단 불가':'과목명 없음'});
      continue;
    }
    const ctx=contexts[resolved.key];
    const maps=courseMaps[resolved.key];

    const rawWeek=(headerAt>=0&&cols.week>=0)?String(row[cols.week]??'').trim():'';
    if(rawWeek){
      week=parseExcuseWeek(rawWeek,defaultWeek);weekSource='파일 주차';
    }else if(date){
      if(!ctx.week1){
        unmatched.push({row:ri+1,course:ctx.label,student_no:no,name:nm,reason:'해당 과목 1주차 시작 날짜 미설정'});
        continue;
      }
      const calc=excuseWeekFromDate(date,ctx.week1);
      if(!calc||calc<1||calc>15){
        unmatched.push({row:ri+1,course:ctx.label,student_no:no,name:nm,reason:`수업기간 밖 날짜 ${date}`});
        continue;
      }
      week=calc;weekSource=`날짜 ${date}`;
    }

    if([1,15].includes(week)){
      unmatched.push({row:ri+1,course:ctx.label,student_no:no,name:nm,reason:'1·15주차는 자동출석 고정'});
      continue;
    }
    if(week<2||week>15){
      unmatched.push({row:ri+1,course:ctx.label,student_no:no,name:nm,reason:`주차 범위 오류 (${week})`});
      continue;
    }

    let st=no?maps.byNo.get(no):null,matchedBy='학번';
    if(!st&&nm){
      const arr=maps.byName.get(nm)||[];
      if(arr.length===1){st=arr[0];matchedBy='이름'}
    }
    if(!st){
      unmatched.push({
        row:ri+1,course:ctx.label,student_no:no,name:nm,
        reason:nm&&((maps.byName.get(nm)||[]).length>1)?'해당 과목 동명이인':'해당 과목 명단 불일치'
      });
      continue;
    }

    for(const p of periods){
      const key=`${resolved.key}-${st.id}-${week}-${p}`;if(seen.has(key))continue;seen.add(key);
      out.push({
        course:resolved.key,course_slot:ctx.slot,course_label:ctx.label,
        student_id:Number(st.id),student_no:st.student_no||no,name:st.name,
        week:Number(week),period:Number(p),matched_by:matchedBy,date,week_source:weekSource,
        request_start:requestStart,request_end:requestEnd,
        request_period:(requestStart||requestEnd)?`${requestStart||'?'} ~ ${requestEnd||requestStart||'?'}`:'',
        source_period:cols.officialPeriod?String(row[cols.period]??'').trim():''
      });
    }
  }
  return {items:out,unmatched};
}
function buildExcusePreview(rows,roster,defaultWeek,defaultPeriods,week1Date=''){
  const aliases={
    no:['학번','학생번호','studentno','studentnumber','studentid'],
    name:['이름','성명','학생명','name'],
    week:['주차','week','수업주차'],
    date:['공결일','공결일자','결석일','결석일자','수업일','수업일자','수업일자교시','해당일','대상일','날짜','일자','date'],
    period:['교시','period','시간','수업교시'],
    decision:['승인','승인여부','처리상태','상태','결과','인정여부']
  };
  const normAliases=k=>aliases[k].map(normExcuseHeader);
  let headerAt=-1,cols={};
  for(let r=0;r<Math.min(rows.length,12);r++){
    const h=(rows[r]||[]).map(normExcuseHeader);
    const find=k=>h.findIndex(x=>normAliases(k).includes(x));
    const no=find('no'),nm=find('name');
    if(no>=0||nm>=0){headerAt=r;cols={no,name:nm,week:find('week'),date:find('date'),period:find('period'),decision:find('decision')};break}
  }
  const byNo=new Map((roster||[]).filter(x=>x.student_no).map(x=>[String(x.student_no).trim(),x]));
  const byName=new Map();
  (roster||[]).forEach(x=>{const k=String(x.name||'').trim();if(!k)return;const a=byName.get(k)||[];a.push(x);byName.set(k,a)});
  const out=[],unmatched=[];const seen=new Set();
  const start=headerAt>=0?headerAt+1:0;

  for(let ri=start;ri<rows.length;ri++){
    const row=rows[ri]||[];if(!row.some(x=>String(x).trim()))continue;
    let no='',nm='',week=Number(defaultWeek),periods=[...defaultPeriods],decision='',date='',weekSource='현재 선택 주차';

    if(headerAt>=0){
      if(cols.no>=0)no=String(row[cols.no]??'').trim().replace(/\.0$/,'');
      if(cols.name>=0)nm=String(row[cols.name]??'').trim();
      if(cols.period>=0)periods=parseExcusePeriods(row[cols.period],defaultPeriods);
      if(cols.decision>=0)decision=String(row[cols.decision]??'').trim();
      if(cols.date>=0)date=parseExcuseDate(row[cols.date]);
      const rawWeek=cols.week>=0?String(row[cols.week]??'').trim():'';
      if(rawWeek){
        week=parseExcuseWeek(rawWeek,defaultWeek);weekSource='파일 주차';
      }else if(date){
        if(!week1Date){unmatched.push({row:ri+1,student_no:no,name:nm,reason:'과목의 1주차 시작 날짜 미설정'});continue}
        const calc=excuseWeekFromDate(date,week1Date);
        if(!calc||calc<1||calc>15){unmatched.push({row:ri+1,student_no:no,name:nm,reason:`수업기간 밖 날짜 ${date}`});continue}
        week=calc;weekSource=`날짜 ${date}`;
      }
    }else{
      const cells=row.map(x=>String(x??'').trim());
      const ni=cells.findIndex(x=>/^\d{7,12}(?:\.0)?$/.test(x));
      if(ni>=0){no=cells[ni].replace(/\.0$/,'');nm=cells[ni+1]||cells.find((x,i)=>i!==ni&&/[가-힣]{2,}/.test(x))||''}
      else nm=cells.find(x=>/[가-힣]{2,}/.test(x))||'';
      date=cells.map(parseExcuseDate).find(Boolean)||'';
      if(date){
        if(!week1Date){unmatched.push({row:ri+1,student_no:no,name:nm,reason:'과목의 1주차 시작 날짜 미설정'});continue}
        const calc=excuseWeekFromDate(date,week1Date);
        if(!calc||calc<1||calc>15){unmatched.push({row:ri+1,student_no:no,name:nm,reason:`수업기간 밖 날짜 ${date}`});continue}
        week=calc;weekSource=`날짜 ${date}`;
      }
    }

    if(decision&&/(반려|불인정|거절|취소|reject|denied?)/i.test(decision))continue;
    if([1,15].includes(week)){unmatched.push({row:ri+1,student_no:no,name:nm,reason:'1·15주차는 자동출석 고정'});continue}
    if(week<2||week>15){unmatched.push({row:ri+1,student_no:no,name:nm,reason:`주차 범위 오류 (${week})`});continue}

    let st=no?byNo.get(no):null,matchedBy='학번';
    if(!st&&nm){const arr=byName.get(nm)||[];if(arr.length===1){st=arr[0];matchedBy='이름'}}
    if(!st){unmatched.push({row:ri+1,student_no:no,name:nm,reason:nm&&((byName.get(nm)||[]).length>1)?'동명이인':'명단 불일치'});continue}
    for(const p of periods){
      const key=`${st.id}-${week}-${p}`;if(seen.has(key))continue;seen.add(key);
      out.push({student_id:Number(st.id),student_no:st.student_no||no,name:st.name,week:Number(week),period:Number(p),matched_by:matchedBy,date,week_source:weekSource});
    }
  }
  return {items:out,unmatched};
}

function startTeacherAttendanceMonitor(pane,sem,key,w){
  const host=pane.querySelector('[data-att-live]');if(!host)return;
  const valid=()=>host.isConnected&&teacherCourse===key&&Number(selectedSemester()?.id)===Number(sem.id)&&Number(pane.querySelector('#taWeek')?.value)===w&&!pane.classList.contains('hidden')&&host.getClientRects().length>0;
  const small=isChinese(key),prefix=small?cPrefix(key):'lg',slot=course(key).slot;
  const scoped=(table,fields)=>{let q=sb.from(table).select(fields).eq('semester_id',sem.id);if(!small)q=q.eq('slot',slot);return q};
  async function tick(){
    if(!valid())return;
    try{
      const [students,records,controls]=await Promise.all([scoped(prefix+'_students','id,name,student_no').order('student_no'),scoped(prefix+'_attendance_records','student_id,period,start_ok,end_ok,excused').eq('week',w),sb.from('attendance_period_controls').select('period,start_state,end_state').eq('semester_id',sem.id).eq('course_key',slot).eq('week',w)]);
      if(!valid())return;
      if(students.error||records.error||controls.error)throw Error('현황 조회 실패');
      const roster=students.data||[],by=new Map((records.data||[]).map(r=>[r.student_id+'-'+r.period,r]));
      const open=(controls.data||[]).flatMap(c=>['start','end'].filter(k=>c[k+'_state']==='open').map(k=>[c.period,k]));
      host.innerHTML='<b>실시간 출석 인증 현황</b><div class="muted">현재 수강 명단 기준 · 2초 간격 갱신 · '+new Date().toLocaleTimeString('ko-KR')+'</div>'+(!open.length?'<div class="muted">출석 입력을 열면 현황이 표시됩니다.</div>':open.map(([period,kind])=>{
        let done=0,excused=0;const missing=[];
        for(const st of roster){const r=by.get(st.id+'-'+period);if(r?.excused)excused++;else if(r?.[kind+'_ok'])done++;else missing.push(st)}
        return '<div class="q"><b>'+period+'교시 '+(kind==='start'?'시작':'종료')+'</b><div>전체 '+roster.length+'명 · 공결 '+excused+'명 · <b style="color:#15803d">인증 완료 '+done+'명</b> · <b style="color:#dc2626">미인증 '+missing.length+'명</b></div><div style="color:#dc2626;overflow-wrap:anywhere">'+(missing.length?missing.map(st=>esc(st.name)+' ('+esc(st.student_no||'-')+')').join(', '):'미인증 학생 없음')+'</div></div>';
      }).join(''));
    }catch(e){if(valid())host.innerHTML='<div class="bad">실시간 현황 조회 실패 · 다시 조회합니다.</div>'}
    if(valid())setTimeout(tick,2000);
  }
  tick();
}
// Attendance word copy: reuse only the same course/period, never attendance data or gate state.
function attendanceCopyQuery(table,fields,semId,slot,first,last){
  let q=sb.from(table).select(fields).eq('semester_id',semId).gte('week',first).lte('week',last);
  if(slot)q=q.eq('slot',slot);
  return q;
}
async function readAttendanceCopyTarget(key,semId,first,last){
  const prefix=isChinese(key)?cPrefix(key):'lg',slot=isChinese(key)?null:course(key).slot;
  const [wr,weekr,cr]=await Promise.all([
    attendanceCopyQuery(prefix+'_attendance_words','week,period,start_word,end_word',semId,slot,first,last),
    attendanceCopyQuery(prefix+'_attendance_weeks','week,finalized',semId,slot,first,last),
    sb.from('attendance_period_controls').select('week,period,start_state,end_state,start_opened_at,start_closed_at,end_opened_at,end_closed_at').eq('semester_id',semId).eq('course_key',course(key).slot).gte('week',first).lte('week',last)
  ]);
  const bad=[wr,weekr,cr].find(r=>r.error);if(bad)throw bad.error;
  // Read all matching records, including manual/excused records, without reading student names.
  const records=[];
  for(let i=0;;i+=500){
    const r=await attendanceCopyQuery(prefix+'_attendance_records','week,period',semId,slot,first,last).order('week').order('period').order('student_id').range(i,i+499);
    if(r.error)throw r.error;
    records.push(...(r.data||[]));
    if((r.data||[]).length<500)break;
  }
  return {words:wr.data||[],weeks:weekr.data||[],controls:cr.data||[],records};
}
function buildAttendanceCopyPlan(source,target){
  const periodKey=r=>Number(r.week)+':'+Number(r.period);
  const words=new Map(target.words.map(r=>[periodKey(r),r])),weeks=new Map(target.weeks.map(r=>[Number(r.week),r]));
  const controls=new Map(target.controls.map(r=>[periodKey(r),r]));
  const seen=new Set(target.records.map(periodKey));
  const filled=v=>typeof v==='string'&&v.trim().length>0;
  const plan={rows:[],copied:0,existing:0,locked:0,sourceEmpty:0};
  for(const src of source){
    const w=Number(src.week),p=Number(src.period);
    if(w<2||w>14||p<1||p>3)continue;
    const k=periodKey(src),dst=words.get(k),wk=weeks.get(w),ctrl=controls.get(k);
    const locked=!wk||wk.finalized||seen.has(k)||(ctrl&&((ctrl.start_state||'waiting')!=='waiting'||(ctrl.end_state||'waiting')!=='waiting'||ctrl.start_opened_at||ctrl.start_closed_at||ctrl.end_opened_at||ctrl.end_closed_at));
    const changes={};
    for(const field of ['start_word','end_word']){
      if(!filled(src[field]))plan.sourceEmpty++;
      else if(locked)plan.locked++;
      else if(filled(dst?.[field]))plan.existing++;
      else {changes[field]=src[field];plan.copied++;}
    }
    if(Object.keys(changes).length)plan.rows.push({week:w,period:p,dst,changes});
  }
  return plan;
}
function attendanceWordCopyPanel(sem){
  const opts=semesters.filter(x=>Number(x.id)!==Number(sem.id)).map(x=>'<option value="'+Number(x.id)+'">'+esc(x.name)+'</option>').join('');
  return '<div class="q" style="margin-top:10px"><b>이전 학기 출석 단어 복사</b><div class="toolbar" style="margin-top:6px"><label>원본 학기<select id="attendanceCopySource"><option value="">학기 선택</option>'+opts+'</select></label><button id="copyAttendanceWeek" class="primary">선택 주차 단어 복사</button><button id="copyAttendanceAll">전체 학기 단어 복사</button></div><div class="muted">같은 과목·주차·교시의 시작·종료 단어만 빈칸에 복사합니다. 1·15주차, 이미 설정된 단어, 출석을 진행한 교시 및 확정 주차는 유지합니다.</div><div id="attendanceCopyMsg" class="muted" aria-live="polite"></div></div>';
}
function bindAttendanceWordCopy(pane,sem,key,refresh){
  const sourceSelect=pane.querySelector('#attendanceCopySource'),weekBtn=pane.querySelector('#copyAttendanceWeek'),allBtn=pane.querySelector('#copyAttendanceAll'),status=pane.querySelector('#attendanceCopyMsg');
  const weekSelect=pane.querySelector('#taWeek');
  const active=()=>weekBtn.isConnected&&teacherCourse===key&&Number(selectedSemester()?.id)===Number(sem.id)&&currentTeacherTab==='attendance';
  const dirty=()=>[...pane.querySelectorAll('[data-start],[data-end]')].some(el=>el.value!==el.defaultValue);
  let busy=false;
  const run=async all=>{
    if(busy||!active())return;
    const source=semesters.find(s=>Number(s.id)===Number(sourceSelect.value)),w=Number(weekSelect.value);
    if(!source||Number(source.id)===Number(sem.id)){msg(status,'원본 학기를 선택하세요.');return;}
    if(!all&&(w<2||w>14)){msg(status,'1·15주차는 자동 출석으로 단어 복사가 필요하지 않습니다.');return;}
    if(dirty()){msg(status,'현재 입력 중인 단어를 먼저 저장한 뒤 복사하세요.');return;}
    const first=all?2:w,last=all?14:w,slot=isChinese(key)?null:course(key).slot,prefix=isChinese(key)?cPrefix(key):'lg',table=prefix+'_attendance_words';
    const current=()=>active()&&Number(sourceSelect.value)===Number(source.id)&&(all||Number(weekSelect.value)===w);
    busy=true;weekBtn.disabled=allBtn.disabled=sourceSelect.disabled=weekSelect.disabled=true;
    let changed=0;
    try{
      msg(status,'복사할 단어와 대상 출석 설정 확인 중…',true);
      const [sr,target]=await Promise.all([attendanceCopyQuery(table,'week,period,start_word,end_word',source.id,slot,first,last),readAttendanceCopyTarget(key,sem.id,first,last)]);
      if(sr.error)throw sr.error;if(!current())return;
      let plan=buildAttendanceCopyPlan(sr.data||[],target);
      const summary=courseLabel(key)+' · '+source.name+' → '+sem.name+'\n'+(all?'2~14주차 전체':w+'주차')+' · 복사 가능 '+plan.copied+'개 / 기존 단어 유지 '+plan.existing+'개 / 진행·확정 교시 유지 '+plan.locked+'개';
      if(!plan.copied){msg(status,summary+' · 복사할 새 단어가 없습니다.',true);return;}
      if(!confirm(summary+'\n빈칸에만 복사할까요? 출석 기록과 열기/마감 상태는 복사하지 않습니다.')||!current()||dirty())return;
      // Re-read immediately before writing, in case the professor began attendance or edited a word.
      const latest=await readAttendanceCopyTarget(key,sem.id,first,last);
      if(!current()||dirty())return;
      const fresh=buildAttendanceCopyPlan(sr.data||[],latest);
      const signature=p=>JSON.stringify(p.rows.map(r=>[r.week,r.period,r.dst||null,r.changes]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]));
      if(signature(plan)!==signature(fresh))throw Error('대상 출석 설정이 변경됐습니다. 다시 확인 후 복사하세요.');
      plan=fresh;
      const rows=plan.rows.sort((a,b)=>a.week-b.week||a.period-b.period);
      let checkedWeek=null;
      for(const r of rows){
        if(!current())throw Error('과목·학기 또는 주차 선택이 변경됐습니다.');
        // Recheck each week before writing its periods; conditional writes below also guard both words.
        if(checkedWeek!==r.week){
          const check=await readAttendanceCopyTarget(key,sem.id,r.week,r.week);
          const recheck=buildAttendanceCopyPlan((sr.data||[]).filter(x=>Number(x.week)===r.week),check);
          if(signature({rows:rows.filter(x=>x.week===r.week)})!==signature(recheck))throw Error('출석이 진행됐거나 단어가 변경됐습니다. 복사를 중단합니다.');
          checkedWeek=r.week;
        }
        if(!current()||dirty())throw Error('과목·학기 또는 입력 내용이 변경됐습니다.');
        let result;
        if(r.dst){
          let req=sb.from(table).update(r.changes).eq('semester_id',sem.id).eq('week',r.week).eq('period',r.period);
          if(slot)req=req.eq('slot',slot);
          for(const field of ['start_word','end_word'])req=r.dst[field]==null?req.is(field,null):req.eq(field,r.dst[field]);
          result=await req.select('week,period');
        }else{
          result=await sb.from(table).insert({semester_id:sem.id,...(slot?{slot}:{}),week:r.week,period:r.period,start_word:'',end_word:'',...r.changes}).select('week,period');
        }
        if(result.error||result.data?.length!==1)throw result.error||Error('대상 단어가 변경되어 복사를 중단합니다.');
        changed+=Object.keys(r.changes).length;
      }
      if(active()){await refresh();msg(status,'출석 단어 '+changed+'개 복사 완료 · 기존 단어 및 출석 기록 유지',true);}
    }catch(e){if(active()){if(changed&&!dirty())await refresh();msg(status,'복사 중단: '+(e?.message||String(e))+' · 복사된 '+changed+'개는 유지됩니다.');}}
    finally{busy=false;weekBtn.disabled=allBtn.disabled=sourceSelect.disabled=weekSelect.disabled=false;}
  };
  weekBtn.onclick=()=>run(false);allBtn.onclick=()=>run(true);
}
async function renderTeacherAttendance(){
  const pane=$('#tattendance'),sem=selectedSemester(),monitorKey=teacherCourse;
  pane.innerHTML=`<div class="card"><h3 class="section-title">${esc(courseLabel(teacherCourse))} 출석 설정</h3><label style="max-width:220px;display:block">주차<select id="taWeek">${weekOpts()}</select></label>${attendanceWordCopyPanel(sem)}<div id="taBody" style="margin-top:10px"></div></div>`;

  const load=async()=>{
    const w=Number($('#taWeek').value);
    let week,words,recs,roster,excusedAll;
    const courseKey=course(teacherCourse).slot;
    if(isChinese(teacherCourse)){
      const p=cPrefix(teacherCourse);
      [{data:week},{data:words},{data:recs},{data:roster},{data:excusedAll}]=await Promise.all([
        sb.from(`${p}_attendance_weeks`).select('*').eq('semester_id',sem.id).eq('week',w).maybeSingle(),
        sb.from(`${p}_attendance_words`).select('*').eq('semester_id',sem.id).eq('week',w).order('period'),
        sb.from(`${p}_attendance_records`).select('*').eq('semester_id',sem.id).eq('week',w),
        sb.from(`${p}_students`).select('id,student_no,name').eq('semester_id',sem.id).order('student_no'),
        sb.from(`${p}_attendance_records`).select('student_id,excused').eq('semester_id',sem.id).eq('excused',true)
      ]);
    }else{
      const sl=course(teacherCourse).slot;
      [{data:week},{data:words},{data:recs},{data:roster},{data:excusedAll}]=await Promise.all([
        sb.from('lg_attendance_weeks').select('*').eq('semester_id',sem.id).eq('slot',sl).eq('week',w).maybeSingle(),
        sb.from('lg_attendance_words').select('*').eq('semester_id',sem.id).eq('slot',sl).eq('week',w).order('period'),
        sb.from('lg_attendance_records').select('*').eq('semester_id',sem.id).eq('slot',sl).eq('week',w),
        sb.from('lg_students').select('id,student_no,name').eq('semester_id',sem.id).eq('slot',sl).order('student_no'),
        sb.from('lg_attendance_records').select('student_id,excused').eq('semester_id',sem.id).eq('slot',sl).eq('excused',true)
      ]);
    }

    const ctrlR=await sb.from('attendance_period_controls').select('*').eq('semester_id',sem.id).eq('course_key',courseKey).eq('week',w).order('period');
    if(ctrlR.error){
      $('#taBody').innerHTML=`<div class="bad">출석 열기·마감 상태를 불러오지 못했습니다: ${esc(ctrlR.error.message)}</div>`;
      return;
    }
    const controls=ctrlR.data||[];
    const ctrlBy=new Map(controls.map(c=>[Number(c.period),c]));
    const by=new Map((recs||[]).map(r=>[`${r.student_id}-${r.period}`,r]));
    const excusedCountByStudent=new Map();
    for(const r of (excusedAll||[])){
      const sid=Number(r.student_id);
      excusedCountByStudent.set(sid,(excusedCountByStudent.get(sid)||0)+1);
    }

    const stateOf=(period,kind)=>ctrlBy.get(Number(period))?.[`${kind}_state`]||'waiting';
    const endClosed=period=>stateOf(period,'end')==='closed';

    const status=(r,finalized,closed=false)=>{
      const done=!!finalized||!!closed;
      if(r?.excused)return'공결';
      if(!r)return done?'결석':'미확인';
      if(r.start_ok&&r.end_ok)return'출석';
      if(!r.start_ok&&r.end_ok)return'지각';
      if(r.start_ok&&!r.end_ok)return done?'조퇴':'시작확인';
      return done?'결석':'미확인';
    };
    const statusKey=(r,finalized,closed=false)=>{
      const s=status(r,finalized,closed);
      if(s==='출석')return'present';if(s==='지각')return'late';if(s==='조퇴')return'early';if(s==='결석')return'absent';if(s==='공결')return'excused';return'absent';
    };
    const optionHtml=(r,finalized)=>{
      const cur=statusKey(r,finalized,true);
      return [['present','출석'],['late','지각'],['early','조퇴'],['absent','결석'],['excused','공결']].map(([v,t])=>`<option value="${v}" ${cur===v?'selected':''}>${t}</option>`).join('');
    };

    const gateButton=(period,kind)=>{
      const state=stateOf(period,kind),label=kind==='start'?'시작 출석':'종료 출석';
      let bg='#e5e7eb',fg='#374151',text=`${label} 열기`;
      if(state==='open'){bg='#16a34a';fg='white';text=`${label} 마감`}
      else if(state==='closed'){bg='#dc2626';fg='white';text=`${label} 마감됨`}
      const disabled=!!week?.finalized;
      return `<button type="button" data-gate-period="${period}" data-gate-kind="${kind}" data-gate-state="${state}" ${disabled?'disabled':''} style="background:${bg};color:${fg};border-color:${bg};min-height:40px;opacity:${disabled?'.55':'1'}">${disabled?'주차 확정됨':text}</button>`;
    };

    const auto=[1,15].includes(w);
    const canEdit=!auto&&!!week?.finalized;
    const showAudit=!auto;
    const anyGateOpen=controls.some(c=>c.start_state==='open'||c.end_state==='open');

    $('#taBody').innerHTML=`
      ${auto?`<div class="notice" style="margin-bottom:10px"><b>${w}주차 자동 출석 고정</b><br>${w===1?'수강 정정기간':'기말고사 기간'}이므로 모든 학생의 ${w}주차 1·2·3교시는 자동으로 출석 처리됩니다. 출석 단어 입력과 주차 확정 작업이 필요하지 않습니다.</div>`:''}
      ${!auto&&!week?.finalized?'<div class="notice" style="margin-bottom:10px"><b>교시별 출석 열기·마감</b><br><b style="color:#15803d">초록색 = 출석 입력 진행 중(교수자 화면)</b> · <b style="color:#dc2626">빨간색 = 출석 입력 마감</b> · <b style="color:#6b7280">회색 = 출석 시작 전 대기</b>.<br>학생 화면에서는 파란색 = 입력 가능, 초록색 = 출석 확인 완료, 빨간색 = 미완료 상태에서 마감, 회색 = 대기로 표시됩니다. 종료 출석을 열면 그 교시의 시작 출석은 자동 마감됩니다.</div>':''}
      ${!auto&&week?.finalized?'<div class="notice" style="margin-bottom:10px"><b>교수자 출석 수정 가능</b><br>학생별 상태를 바꾼 뒤 <b>수정 저장</b>을 누르세요. 학생이 실제 입력한 시간은 수정해도 보존되며, 교수 수정 이력도 별도로 기록됩니다.</div>':''}
      ${!auto&&!week?.finalized?'<div class="muted" style="margin-bottom:10px">학생별 출석 수정은 먼저 이 주차의 출석을 확정한 뒤 사용할 수 있습니다. <b>기록 보기</b>는 확정 전에도 사용할 수 있습니다.</div>':''}
      <div class="grid g3">
        ${[1,2,3].map(i=>{
          const x=(words||[]).find(a=>a.period===i)||{};
          const c=ctrlBy.get(i)||{};
          return `<div class="q">
            <b>${i}교시</b>
            <label>시작 단어<input data-start="${i}" value="${esc(x.start_word||'')}" ${auto||week?.finalized?'disabled':''}></label>
            <label>종료 단어<input data-end="${i}" value="${esc(x.end_word||'')}" ${auto||week?.finalized?'disabled':''}></label>
            ${!auto?`<div class="row" style="margin-top:10px;gap:7px;flex-wrap:wrap">${gateButton(i,'start')}${gateButton(i,'end')}</div>
            <div class="muted" style="margin-top:7px">시작: ${c.start_state==='open'?'<b style="color:#15803d">입력 가능</b>':c.start_state==='closed'?'<b style="color:#dc2626">마감</b>':'대기'} · 종료: ${c.end_state==='open'?'<b style="color:#15803d">입력 가능</b>':c.end_state==='closed'?'<b style="color:#dc2626">마감</b>':'대기'}</div>`:''}
          </div>`;
        }).join('')}
      </div>
      ${Number(sem.id)>2&&!auto&&!week?.finalized?`<div class="card" data-att-live aria-live="polite">실시간 현황 조회 중…</div>`:''}
      <div class="row"><button id="saveWords" class="primary" ${auto||week?.finalized?'disabled':''}>${auto?`${w}주차 단어 입력 불필요`:'6개 단어 저장'}</button><button id="finalizeWeek" class="${week?.finalized?'danger':''}" ${auto?'disabled':''}>${auto?`${w}주차 자동 출석 고정`:(week?.finalized?'주차 확정 해제':'이 주차 출석 확정')}</button></div>
      <div id="taMsg" class="muted" style="margin-top:8px"></div>
      <div class="q"><b>${w}주차 상태: ${auto?'자동 출석 확정':(week?.finalized?'확정됨':'아직 미확정')}</b>${anyGateOpen?' · <span style="color:#15803d">출석 입력 진행 중</span>':''}</div>
      ${!auto?`<div class="card" style="margin-top:12px;background:#f8fbff"><h4 style="margin:0 0 8px">4과목 통합 공결 반영</h4><div class="muted">소형1·소형2·대형1·대형2 공결 자료를 <b>한 파일에 함께 넣어도 됩니다.</b> 파일의 <b>과목명</b>을 먼저 확인한 뒤 해당 과목 학생 명단에서 학번을 우선으로 자동 매칭하고, 날짜가 있으면 그 과목의 1주차 시작일을 기준으로 주차를 계산합니다. 인천대 공결 엑셀의 <b>공결 요청 기간</b>은 확인용으로 함께 보여주고, 실제 출석 반영은 <b>교과목명 + 수업일자/교시</b>를 기준으로 처리합니다. 원자료의 <b>4·5·6교시는 수업의 1·2·3교시</b>로 자동 변환합니다. 과목명이 없거나 판단할 수 없는 행은 자동 반영하지 않고 <b>확인 필요</b>로 따로 보여줍니다. 실제 반영은 대상 주차가 이미 확정된 경우에만 됩니다.</div><div class="row" style="margin-top:10px;gap:10px;flex-wrap:wrap"><label style="display:flex;align-items:center;gap:5px"><input type="checkbox" data-excuse-default-period="1" checked style="width:auto;min-height:auto">1교시</label><label style="display:flex;align-items:center;gap:5px"><input type="checkbox" data-excuse-default-period="2" checked style="width:auto;min-height:auto">2교시</label><label style="display:flex;align-items:center;gap:5px"><input type="checkbox" data-excuse-default-period="3" checked style="width:auto;min-height:auto">3교시</label><input id="excuseFile" type="file" accept=".xlsx,.xls,.csv,.txt" style="max-width:360px"><button id="analyzeExcuse">4과목 파일 분석</button></div><div id="excusePreview" class="muted" style="margin-top:10px"></div></div>`:''}
      <div class="muted" style="margin:10px 0 6px">※ 학생 이름 옆 <b style="color:#dc2626">(숫자)</b>는 이번 학기 누적 <b>공결 교시 수</b>입니다. 공결이 0이면 표시하지 않습니다.</div>
      <div class="tablewrap"><table><thead><tr><th>학번</th><th>이름</th><th>1교시</th><th>2교시</th><th>3교시</th>${showAudit?'<th>기록</th>':''}${canEdit?'<th>수정</th>':''}</tr></thead><tbody>
        ${(roster||[]).map(s=>{const ec=excusedCountByStudent.get(Number(s.id))||0;return `<tr><td>${esc(s.student_no||'-')}</td><td>${esc(s.name)}${ec?` <span style="color:#dc2626;font-weight:800">(${ec})</span>`:''}</td>${[1,2,3].map(p=>{const r=by.get(`${s.id}-${p}`);return canEdit?`<td><select data-att-status="${s.id}-${p}" style="min-width:82px">${optionHtml(r,true)}</select></td>`:`<td>${status(r,week?.finalized,endClosed(p))}</td>`}).join('')}${showAudit?`<td><button class="smallbtn" data-audit-att="${s.id}">기록 보기</button></td>`:''}${canEdit?`<td><button class="smallbtn" data-save-att="${s.id}">수정 저장</button></td>`:''}</tr>`}).join('')}
      </tbody></table></div>
      <div id="auditPanel" class="card hidden" style="margin-top:12px;background:#fafbff"></div>`;

    if(auto)return;
    if(Number(sem.id)>2&&!week?.finalized)startTeacherAttendanceMonitor(pane,sem,monitorKey,w);

    $('#saveWords').onclick=async()=>{
      if(anyGateOpen){msg($('#taMsg'),'출석 입력이 진행 중입니다. 시작·종료 출석을 모두 마감한 뒤 단어를 수정하세요.');return}
      const rows=[1,2,3].map(p=>({semester_id:sem.id,...(!isChinese(teacherCourse)?{slot:course(teacherCourse).slot}:{}),week:w,period:p,start_word:$(`[data-start="${p}"]`).value.trim(),end_word:$(`[data-end="${p}"]`).value.trim()}));
      const table=isChinese(teacherCourse)?`${cPrefix(teacherCourse)}_attendance_words`:'lg_attendance_words';
      const conflict=isChinese(teacherCourse)?'semester_id,week,period':'semester_id,slot,week,period';
      const {error}=await sb.from(table).upsert(rows,{onConflict:conflict});
      if(error)msg($('#taMsg'),error.message);else msg($('#taMsg'),'출석 단어 6개를 저장했습니다.',true);
    };

    $('#taBody').querySelectorAll('[data-gate-kind]').forEach(btn=>{
      btn.onclick=async()=>{
        const period=Number(btn.dataset.gatePeriod),kind=btn.dataset.gateKind,state=btn.dataset.gateState;
        const gateKey=`teacher-attendance:${sem.id}:${courseKey}:${w}:${period}:${kind}`;
        if(activeWriteOperations.has(gateKey)||Date.now()<(recentGateActions.get(gateKey)||0))return;
        let action=state==='open'?'close':'open';
        const label=kind==='start'?'시작 출석':'종료 출석';

        if(state==='open'){
          const text=kind==='end'
            ?`${period}교시 종료 출석을 마감할까요?\n마감 후 학생들은 종료 단어를 더 이상 입력할 수 없습니다.`
            :`${period}교시 시작 출석을 마감할까요?\n마감 후 학생들은 시작 단어를 더 이상 입력할 수 없습니다.`;
          if(!confirm(text))return;
        }else if(state==='closed'){
          const otherEndState=kind==='start'?stateOf(period,'end'):'';
          const extra=(kind==='start'&&otherEndState==='closed')
            ?'\n시작 출석을 다시 열면 이 교시의 종료 출석은 대기 상태로 되돌아갑니다.'
            :'';
          if(!confirm(`${period}교시 ${label}을 다시 열까요?${extra}`))return;
        }else if(kind==='end'){
          if(!confirm(`${period}교시 종료 출석을 시작할까요?\n종료 출석을 열면 시작 출석은 자동으로 마감됩니다.`))return;
        }

        activeWriteOperations.add(gateKey);
        btn.disabled=true;btn.textContent='처리 중…';
        try{
          const {data,error}=await sb.rpc('teacher_set_attendance_gate',{
            p_semester_id:sem.id,p_course_key:courseKey,p_week:w,p_period:period,p_kind:kind,p_action:action
          });
          if(error||!data?.ok)throw new Error(data?.message||error?.message||'출석 버튼 변경에 실패했습니다.');
          // 화면이 먼저 다시 그려져도 3초 내 재클릭을 무시한다.
          recentGateActions.set(gateKey,Date.now()+3000);
          const done=action==='open'?`${period}교시 ${label}을 열었습니다.`:`${period}교시 ${label}을 마감했습니다.`;
          msg($('#taMsg'),data.already?`${done} (이미 처리된 상태)`:done,true);
          publishLive(sem.id,courseKey,'attendance');
          await load();
        }catch(e){
          msg($('#taMsg'),e?.message||'출석 버튼 변경에 실패했습니다.');
        }finally{
          activeWriteOperations.delete(gateKey);
          if(btn.isConnected){btn.disabled=false;btn.textContent=state==='open'?`${label} 마감`:`${label} 열기`;}
        }
      };
    });

    $('#finalizeWeek').onclick=async()=>{
      const finalizeKey=`teacher-week-finalize:${sem.id}:${courseKey}:${w}`;
      if(activeWriteOperations.has(finalizeKey)||Date.now()<(recentGateActions.get(finalizeKey)||0))return;
      if(!week?.finalized){
        const extra=anyGateOpen?'\n현재 입력 중인 출석 버튼이 있습니다. 주차를 확정하면 학생 입력은 더 이상 인정되지 않습니다.':'';
        if(!confirm(`${w}주차 출석을 확정할까요? 미입력 교시는 결석으로 기록됩니다.${extra}`))return;
      }
      activeWriteOperations.add(finalizeKey);
      const button=$('#finalizeWeek');button.disabled=true;button.textContent='처리 중…';
      try{
        let r;
        if(isChinese(teacherCourse))r=await sb.rpc(`${cPrefix(teacherCourse)}_set_attendance_week_finalized`,{p_semester_id:sem.id,p_week:w,p_finalized:!week?.finalized});
        else r=await sb.rpc('lg_set_attendance_week_finalized',{p_semester_id:sem.id,p_slot:course(teacherCourse).slot,p_week:w,p_finalized:!week?.finalized});
        if(r.error)throw r.error;
        recentGateActions.set(finalizeKey,Date.now()+3000);
        await load();
      }catch(e){alert(e?.message||'주차 확정 상태를 변경하지 못했습니다.')}
      finally{
        activeWriteOperations.delete(finalizeKey);
        if(button.isConnected){button.disabled=false;button.textContent=week?.finalized?'주차 확정 해제':'이 주차 출석 확정'}
      }
    };

    $('#taBody').querySelectorAll('[data-audit-att]').forEach(btn=>{
      btn.onclick=async()=>{
        const sid=Number(btn.dataset.auditAtt),st=(roster||[]).find(x=>Number(x.id)===sid),panel=$('#auditPanel');if(!st)return;
        panel.classList.remove('hidden');panel.innerHTML=`<h3 class="section-title">학번 ${esc(st.student_no||'-')} · ${esc(st.name)} · ${w}주차 기록</h3><div class="muted">기록을 불러오는 중…</div>`;
        const [attemptR,editR]=await Promise.all([
          sb.from('attendance_attempt_logs').select('*').eq('semester_id',sem.id).eq('course_key',courseKey).eq('student_id',sid).eq('week',w).order('attempted_at',{ascending:false}).limit(100),
          sb.from('attendance_manual_edit_logs').select('*').eq('semester_id',sem.id).eq('course_key',courseKey).eq('student_id',sid).eq('week',w).order('edited_at',{ascending:false}).limit(100)
        ]);
        if(attemptR.error||editR.error){panel.innerHTML=`<h3 class="section-title">학번 ${esc(st.student_no||'-')} · ${esc(st.name)} · ${w}주차 기록</h3><div class="bad">기록을 불러오지 못했습니다: ${esc(attemptR.error?.message||editR.error?.message||'오류')}</div>`;return}
        const periods=[1,2,3].map(p=>{const r=by.get(`${sid}-${p}`),c=ctrlBy.get(p)||{};return `<div class="q"><b>${p}교시</b><div>현재 상태: <b>${status(r,week?.finalized,endClosed(p))}</b></div><div class="muted">학생 시작 입력: ${fmtDT(r?.start_checked_at)}</div><div class="muted">학생 종료 입력: ${fmtDT(r?.end_checked_at)}</div><div class="muted">시작 출석: ${c.start_state==='open'?'입력 가능':c.start_state==='closed'?'마감':'대기'} · 종료 출석: ${c.end_state==='open'?'입력 가능':c.end_state==='closed'?'마감':'대기'}</div></div>`}).join('');
        const attempts=attemptR.data||[],edits=editR.data||[];
        const attemptHtml=attempts.length?attempts.map(a=>`<tr><td>${fmtDT(a.attempted_at)}</td><td>${a.period}교시</td><td>${a.attempt_kind==='start'?'시작':a.attempt_kind==='end'?'종료':'확인 시도'}</td><td>${a.success?'✅ 성공':'❌ 실패'}</td><td>${esc(a.result_message)}</td><td>${esc(a.attempted_word||'-')}</td></tr>`).join(''):'<tr><td colspan="6" class="muted">서버에 도달한 출석 확인 시도 기록이 없습니다.</td></tr>';
        const editHtml=edits.length?edits.map(e=>`<tr><td>${fmtDT(e.edited_at)}</td><td>${e.period}교시</td><td>${esc(e.old_status)} → <b>${esc(e.new_status)}</b></td><td>${esc(e.editor_email||'-')}</td></tr>`).join(''):'<tr><td colspan="4" class="muted">교수자 수동수정 기록이 없습니다.</td></tr>';
        panel.innerHTML=`<div class="row"><h3 class="section-title" style="margin:0">학번 ${esc(st.student_no||'-')} · ${esc(st.name)} · ${w}주차 기록</h3><button id="closeAudit">닫기</button></div><div class="grid g3" style="margin-top:10px">${periods}</div><h4>학생 출석 확인 시도</h4><div class="muted" style="margin-bottom:6px">성공·실패와 입력 일시를 기록합니다. 마감 후 입력 시도는 <b>시작/종료 출석 마감</b>으로 기록됩니다. 휴대폰의 통신이 끊겨 요청이 서버까지 도달하지 않은 경우에는 기록이 남지 않을 수 있습니다.</div><div class="tablewrap"><table><thead><tr><th>일시</th><th>교시</th><th>구분</th><th>결과</th><th>사유</th><th>입력 단어</th></tr></thead><tbody>${attemptHtml}</tbody></table></div><h4 style="margin-top:14px">교수자 수동수정 이력</h4><div class="tablewrap"><table><thead><tr><th>수정일시</th><th>교시</th><th>변경</th><th>수정자</th></tr></thead><tbody>${editHtml}</tbody></table></div>`;
        $('#closeAudit').onclick=()=>panel.classList.add('hidden');
        panel.scrollIntoView({behavior:'smooth',block:'nearest'});
      };
    });

    if(!auto){
      let excusePreviewData=null;
      const analyzeBtn=$('#analyzeExcuse');
      if(analyzeBtn)analyzeBtn.onclick=async()=>{
        const file=$('#excuseFile')?.files?.[0],preview=$('#excusePreview');
        if(!file){preview.innerHTML='<span class="bad">공결 자료 파일을 먼저 선택하세요.</span>';return}
        const defaults=[...$('#taBody').querySelectorAll('[data-excuse-default-period]:checked')].map(x=>Number(x.dataset.excuseDefaultPeriod));
        if(!defaults.length){preview.innerHTML='<span class="bad">파일에 교시 정보가 없을 때 적용할 기본 교시를 하나 이상 선택하세요.</span>';return}
        analyzeBtn.disabled=true;preview.textContent='4과목 명단과 파일을 분석하는 중…';
        try{
          const [rows,contexts]=await Promise.all([readExcuseFileRows(file),loadAllExcuseCourseContexts(sem)]);
          excusePreviewData=buildUnifiedExcusePreview(rows,contexts,w,defaults);
          const items=excusePreviewData.items||[],unmatched=excusePreviewData.unmatched||[];
          const studentKeys=new Set(items.map(x=>`${x.course}-${x.student_id}`));
          const byCourse={};
          for(const x of items){
            if(!byCourse[x.course_label])byCourse[x.course_label]={students:new Set(),count:0};
            byCourse[x.course_label].students.add(x.student_id);byCourse[x.course_label].count++;
          }
          const summary=Object.entries(byCourse).map(([label,v])=>`${esc(label)} ${v.students.size}명·${v.count}교시`).join(' / ');
          const sample=items.slice(0,20).map(x=>`<tr><td>${esc(x.course_label)}</td><td>${esc(x.student_no||'-')}</td><td>${esc(x.name)}</td><td>${esc(x.request_period||'-')}</td><td>${esc(x.date||'-')}</td><td>${x.week}주차</td><td>${x.period}교시${x.source_period?` <span class="muted">(원자료 ${esc(x.source_period)}교시)</span>`:''}</td><td>${esc(x.week_source||'')}</td><td>${esc(x.matched_by)}</td></tr>`).join('');
          const bad=unmatched.slice(0,15).map(x=>`${x.row}행 ${esc(x.course||'과목 미확인')} · ${esc(x.student_no||'')} ${esc(x.name||'')} (${esc(x.reason)})`).join('<br>');
          preview.innerHTML=`<div class="ok"><b>${studentKeys.size}명 · ${items.length}개 교시</b>가 4과목에서 자동 매칭됐습니다.${unmatched.length?` · 확인 필요 ${unmatched.length}행`:''}</div>${summary?`<div class="muted" style="margin-top:5px">${summary}</div>`:''}${items.length?`<div class="tablewrap" style="margin-top:8px"><table><thead><tr><th>과목</th><th>학번</th><th>이름</th><th>공결 요청 기간</th><th>실제 수업일</th><th>주차</th><th>교시</th><th>주차 판단</th><th>학생 매칭</th></tr></thead><tbody>${sample}</tbody></table></div><button id="applyExcuseBulk" class="primary" style="margin-top:8px">4과목 공결 ${items.length}건 반영</button>`:''}${unmatched.length?`<details style="margin-top:8px"><summary>확인 필요 ${unmatched.length}행 보기</summary><div class="muted" style="margin-top:6px">${bad}${unmatched.length>15?'<br>…':''}</div></details>`:''}`;

          const apply=$('#applyExcuseBulk');
          if(apply)apply.onclick=async()=>{
            if(!excusePreviewData?.items?.length)return;
            if(!confirm(`자동 분류된 ${studentKeys.size}명, ${items.length}개 교시를 각 과목 출석명단에 공결로 반영할까요?\n과목명이 불명확한 행은 반영하지 않습니다.`))return;
            apply.disabled=true;apply.textContent='4과목 공결 반영 중…';
            let ok=0;const failures=[];
            for(let i=0;i<items.length;i+=20){
              const chunk=items.slice(i,i+20);
              const res=await Promise.all(chunk.map(x=>{
                if(x.course==='chinese1')return sb.rpc('c1_teacher_set_attendance_status',{p_semester_id:sem.id,p_student_id:x.student_id,p_week:x.week,p_period:x.period,p_status:'excused'});
                if(x.course==='chinese2')return sb.rpc('c2_teacher_set_attendance_status',{p_semester_id:sem.id,p_student_id:x.student_id,p_week:x.week,p_period:x.period,p_status:'excused'});
                return sb.rpc('lg_teacher_set_attendance_status',{p_semester_id:sem.id,p_slot:x.course_slot,p_student_id:x.student_id,p_week:x.week,p_period:x.period,p_status:'excused'});
              }));
              res.forEach((r,j)=>{
                const x=chunk[j];
                if(r.error||!r.data?.ok)failures.push(`${x.course_label} · ${x.student_no||'-'} ${x.name} · ${x.week}주차 ${x.period}교시: ${r.data?.message||r.error?.message||'실패'}`);
                else ok++;
              });
              apply.textContent=`4과목 공결 반영 중… ${Math.min(i+20,items.length)}/${items.length}`;
            }
            if(failures.length){
              preview.innerHTML=`<div class="warn"><b>${ok}건 반영 완료, ${failures.length}건 실패</b><br>${failures.slice(0,20).map(esc).join('<br>')}${failures.length>20?'<br>…':''}</div>`;
            }else{
              msg($('#taMsg'),`4과목 공결 ${ok}건을 일괄 반영했습니다.`,true);
              preview.innerHTML=`<div class="ok"><b>4과목 공결 ${ok}건 반영 완료</b></div>`;
            }
            load();
          };
        }catch(e){
          preview.innerHTML=`<span class="bad">파일 분석에 실패했습니다: ${esc(e?.message||String(e))}</span>`;
        }finally{
          analyzeBtn.disabled=false;
        }
      };

      $('#taBody').querySelectorAll('[data-save-att]').forEach(btn=>{
        btn.onclick=async()=>{
          const sid=Number(btn.dataset.saveAtt),st=(roster||[]).find(x=>Number(x.id)===sid);if(!st)return;
          if(!confirm(`학번 ${st.student_no||'-'} ${st.name} 학생의 ${w}주차 출석 상태를 수정할까요?`))return;
          const changed=[1,2,3].filter(period=>{const sel=$(`[data-att-status="${sid}-${period}"]`);return sel&&sel.value!==[...sel.options].find(o=>o.defaultSelected)?.value;});
          if(!changed.length){msg($('#taMsg'),'변경한 교시가 없습니다.',true);return;}
          const reqs=changed.map(period=>{const p_status=$(`[data-att-status="${sid}-${period}"]`).value;if(isChinese(teacherCourse))return sb.rpc(`${cPrefix(teacherCourse)}_teacher_set_attendance_status`,{p_semester_id:sem.id,p_student_id:sid,p_week:w,p_period:period,p_status});return sb.rpc('lg_teacher_set_attendance_status',{p_semester_id:sem.id,p_slot:course(teacherCourse).slot,p_student_id:sid,p_week:w,p_period:period,p_status})});
          const results=await Promise.all(reqs),bad=results.find(r=>r.error||!r.data?.ok);if(bad){alert(bad.data?.message||bad.error?.message||'출석 수정에 실패했습니다.');return}msg($('#taMsg'),`학번 ${st.student_no||'-'} ${st.name} 학생의 ${w}주차 출석을 수정했습니다.`,true);load();
        };
      });
    }
  };
  bindAttendanceWordCopy(pane,sem,monitorKey,load);
  $('#taWeek').onchange=load;load();
}

function listeningWeekForDate(first,date){
  if(!first||!date)return null;
  try{
    const parts=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(date));
    const part=t=>parts.find(x=>x.type===t)?.value;
    const localDate=`${part('year')}-${part('month')}-${part('day')}`;
    const days=(Date.parse(localDate+'T00:00:00Z')-Date.parse(first+'T00:00:00Z'))/86400000;
    if(!Number.isFinite(days))return null;
    return Math.min(15,Math.max(1,1+Math.floor(days/7)));
  }catch{return null}
}

function semesterAnswerCopyPanel(sem,finalOnly=false){
  const options=semesters.filter(s=>Number(s.id)!==Number(sem.id)).map(s=>'<option value="'+Number(s.id)+'">'+esc(s.name)+'</option>').join('');
  return '<div class="card"><h3 class="section-title">이전 학기 정답 복사</h3><div class="toolbar"><label>원본 학기<select id="answerCopySource"><option value="">학기 선택</option>'+options+'</select></label><button id="answerCopyBtn" class="primary">'+(finalOnly?'기말 정답 복사':quizLabel(teacherCourse)+'·기말 정답 복사')+'</button></div><div class="muted">'+(finalOnly?'기말 정답만':'1~15차 및 기말 정답만')+' 비공개로 준비합니다. 기존 실제 답안·공개/마감 시험·성적은 덮어쓰지 않습니다.</div></div>';
}
function buildSemesterAnswerCopyPlan(src,dst,srcFinal,dstFinal,blockedQuizIds,finalHasSubmissions){
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const isQuizDefault=d=>Number(d.round)===1&&same(d.answer_key,['A','A','A','A','A']);
  const isFinalDefault=d=>same(d.answer_key,Array.from({length:20},(_,i)=>['A','B','C','D'][i%4]));
  const safe=d=>!d.is_open&&!d.is_closed;
  const plan={inserts:[],updates:[],skips:[],unchanged:[],finalAction:'none'};
  const byRound=new Map(dst.map(d=>[Number(d.round),d]));
  for(const s of src){
    const d=byRound.get(Number(s.round));
    if(!d)plan.inserts.push(s);
    else if(!safe(d)||blockedQuizIds.has(Number(d.id)))plan.skips.push(s.round);
    else if(same(s.answer_key,d.answer_key))plan.unchanged.push(s.round);
    else if(isQuizDefault(d))plan.updates.push({s,d});
    else plan.skips.push(s.round);
  }
  if(srcFinal){
    if(!dstFinal&&!finalHasSubmissions)plan.finalAction='insert';
    else if(!dstFinal||!safe(dstFinal)||finalHasSubmissions)plan.finalAction='skip';
    else if(same(srcFinal.answer_key,dstFinal.answer_key))plan.finalAction='same';
    else if(isFinalDefault(dstFinal))plan.finalAction='update';
    else plan.finalAction='skip';
  }
  return plan;
}
function bindSemesterAnswerCopy(pane,sem,finalOnly=false){
  const btn=pane.querySelector('#answerCopyBtn'),selector=pane.querySelector('#answerCopySource');
  if(!btn||!selector)return;
  const key=teacherCourse,p=cPrefix(key),tab=finalOnly?'final':'quiz';
  const stillSelected=()=>btn.isConnected&&isChinese(key)&&teacherCourse===key&&Number(selectedSemester()?.id)===Number(sem.id)&&currentTeacherTab===tab;
  const refresh=()=>finalOnly?renderTeacherChineseFinal():renderTeacherQuiz();
  const empty=()=>Promise.resolve({data:[],error:null});
  const manualGrades=key==='chinese1';
  btn.onclick=async()=>{
    if(btn.disabled)return;
    const source=semesters.find(s=>Number(s.id)===Number(selector.value));
    if(!source||Number(source.id)===Number(sem.id)||!stillSelected()){alert('복사할 원본 학기를 선택하세요.');return;}
    btn.disabled=true;
    let changed=0;
    try{
      const src=Number(source.id),dst=Number(sem.id);
      const rs=await Promise.all([
        finalOnly?empty():sb.from(`${p}_quizzes`).select('round,answer_key,counted').eq('semester_id',src).gte('round',1).lte('round',15).order('round'),
        finalOnly?empty():sb.from(`${p}_quizzes`).select('id,round,answer_key,is_open,is_closed').eq('semester_id',dst),
        sb.from(`${p}_final_exam`).select('answer_key').eq('semester_id',src).maybeSingle(),
        sb.from(`${p}_final_exam`).select('answer_key,is_open,is_closed').eq('semester_id',dst).maybeSingle(),
        finalOnly?empty():sb.from(`${p}_quiz_submissions`).select('quiz_id').eq('semester_id',dst).range(0,999),
        finalOnly||!manualGrades?empty():sb.from('c1_quiz_manual_grades').select('quiz_id').eq('semester_id',dst).range(0,999),
        sb.from(`${p}_final_submissions`).select('student_id',{count:'exact',head:true}).eq('semester_id',dst)
      ]);
      const bad=rs.find(r=>r.error);if(bad)throw bad.error;
      if(!stillSelected())return;
      const blocked=new Set([...(rs[4].data||[]),...(rs[5].data||[])].map(x=>Number(x.quiz_id)));
      // If the list may be truncated, never replace any existing quiz.
      if(rs[4].data?.length>=1000||rs[5].data?.length>=1000)for(const d of rs[1].data||[])blocked.add(Number(d.id));
      const finalSource=rs[2].data,finalDest=rs[3].data;
      const plan=buildSemesterAnswerCopyPlan(rs[0].data||[],rs[1].data||[],finalSource,finalDest,blocked,rs[6].count!==0);
      const finalLabels={insert:'신규 등록',update:'시스템 기본값 교체',same:'이미 일치',skip:'기존 정답/응시 기록 보존',none:'원본 없음'};
      const summary='원본: '+source.name+' → 대상: '+sem.name+(finalOnly?'':'\n'+quizLabel(key)+' 신규 '+plan.inserts.length+'차 / 기본값 교체 '+plan.updates.length+'차 / 이미 일치 '+plan.unchanged.length+'차 / 기존 보존 '+plan.skips.length+'차')+'\n기말: '+finalLabels[plan.finalAction]+'\n복사하는 정답은 모두 비공개입니다. 성적/응시 기록은 복사하지 않습니다.';
      if(!confirm(summary+'\n진행할까요?')||!stillSelected())return;
      if(plan.inserts.length){
        if(!stillSelected())return;
        const r=await sb.from(`${p}_quizzes`).insert(plan.inserts.map(s=>({semester_id:dst,round:s.round,answer_key:s.answer_key,counted:s.counted,scheduled_week:s.round,is_open:false,is_closed:false,closed_at:null}))).select('round');
        if(r.error)throw r.error;changed+=(r.data||[]).length;
      }
      for(const {s,d} of plan.updates){
        if(!stillSelected())throw Error('선택 과목 또는 학기가 변경되었습니다.');
        const checks=await Promise.all([sb.from(`${p}_quiz_submissions`).select('quiz_id',{head:true,count:'exact'}).eq('semester_id',dst).eq('quiz_id',d.id),...(manualGrades?[sb.from('c1_quiz_manual_grades').select('quiz_id',{head:true,count:'exact'}).eq('semester_id',dst).eq('quiz_id',d.id)]:[])]);
        if(checks.some(r=>r.error||r.count!==0))throw Error('기존 응시 기록이 있거나 확인하지 못했습니다. 교체를 중단합니다.');
        if(!stillSelected())throw Error('선택 과목 또는 학기가 변경되었습니다.');
        const r=await sb.from(`${p}_quizzes`).update({answer_key:s.answer_key,is_open:false,is_closed:false,closed_at:null}).eq('semester_id',dst).eq('id',d.id).eq('is_open',false).eq('is_closed',false).eq('answer_key','{'+d.answer_key.join(',')+'}').select('id');
        if(r.error||r.data?.length!==1)throw r.error||Error('기존 시험의 상태가 변경되어 교체를 중단합니다.');changed++;
      }
      if(plan.finalAction==='insert'||plan.finalAction==='update'){
        if(!stillSelected())throw Error('선택 과목 또는 학기가 변경되었습니다.');
        const row={answer_key:finalSource.answer_key,is_open:false,is_closed:false,closed_at:null};
        let r;
        const check=await sb.from(`${p}_final_submissions`).select('student_id',{head:true,count:'exact'}).eq('semester_id',dst);
        if(check.error||check.count!==0)throw Error('기말 응시 기록이 있거나 확인하지 못했습니다. 교체를 중단합니다.');
        if(!stillSelected())throw Error('선택 과목 또는 학기가 변경되었습니다.');
        if(plan.finalAction==='insert')r=await sb.from(`${p}_final_exam`).insert({semester_id:dst,...row}).select('semester_id');
        else{
          r=await sb.from(`${p}_final_exam`).update(row).eq('semester_id',dst).eq('is_open',false).eq('is_closed',false).eq('answer_key','{'+finalDest.answer_key.join(',')+'}').select('semester_id');
        }
        if(r.error||r.data?.length!==1)throw r.error||Error('기말 시험 상태가 바뀌어 교체를 중단합니다.');changed++;
      }
      alert('정답 복사 완료: '+changed+'건 변경.\n'+summary);
      if(stillSelected())await refresh();
    }catch(e){alert('복사 중단: '+(e?.message||String(e))+'\n이미 변경된 '+changed+'건은 유지됩니다. 다시 확인 후 진행하세요.');if(stillSelected())await refresh();}
    finally{btn.disabled=false;}
  };
}

// Teacher-only exam monitor. Read only submission IDs, never answers or grades.
async function readTeacherExamLive(semId,key,tab,ids){
  const small=isChinese(key),p=small?cPrefix(key):'lg',slot=course(key).slot;
  function scoped(table,cols){let q=sb.from(table).select(cols).eq('semester_id',semId);return small?q:q.eq('slot',slot);}
  async function all(make,order){
    const out=[];
    for(let offset=0;;offset+=500){
      let q=make();for(const col of order)q=q.order(col);
      const r=await q.range(offset,offset+499);if(r.error)throw r.error;
      const rows=r.data||[];out.push(...rows);if(rows.length<500)return out;
    }
  }
  const quiz=tab==='quiz',actualIds=ids.map(Number);
  const [roster,submissions,manual]=await Promise.all([
    all(()=>scoped(p+'_students','id,student_no,name'),['student_no','id']),
    all(()=>{let q=scoped(p+(quiz?'_quiz_submissions':'_final_submissions'),quiz?'student_id,quiz_id':'student_id');
      if(quiz)q=q.in('quiz_id',actualIds);else if(!small)q=q.eq('is_submitted',true);return q;
    },quiz?['quiz_id','student_id']:['student_id']),
    quiz&&key==='chinese1'?all(()=>scoped('c1_quiz_manual_grades','student_id,quiz_id').in('quiz_id',actualIds),['quiz_id','student_id']):Promise.resolve([])
  ]);
  const result=new Map();
  for(const id of ids){
    const done=new Set(submissions.filter(r=>!quiz||Number(r.quiz_id)===Number(id)).map(r=>Number(r.student_id)));
    const adjusted=new Set(manual.filter(r=>Number(r.quiz_id)===Number(id)).map(r=>Number(r.student_id)));
    const missing=roster.filter(st=>!done.has(Number(st.id)));
    result.set(String(id),{total:roster.length,submitted:roster.length-missing.length,missing,manual:roster.filter(st=>adjusted.has(Number(st.id))&&!done.has(Number(st.id)))});
  }
  return result;
}
function examMissingHtml(snapshot,live=true){
  const {total,submitted,missing,manual}=snapshot,manualIds=new Set(manual.map(st=>Number(st.id)));
  return '<div class="q" style="border:1px solid #fecaca;background:#fffafa" aria-live="polite"><b>'+ (live?'실시간 답안 제출 현황':'답안 제출 마감 현황')+'</b><div class="muted">서버 저장 기준 · '+(live?'2초마다 갱신':'마감된 시험')+'</div><div style="margin:6px 0">전체 '+total+'명 · <b style="color:#15803d">제출 '+submitted+'명</b> · <b style="color:#dc2626">미제출 '+missing.length+'명</b></div>'+
    (missing.length?'<div style="display:flex;gap:6px;flex-wrap:wrap">'+missing.map(st=>'<span style="background:#fee2e2;color:#b91c1c;border-radius:6px;padding:5px 8px;font-weight:700">'+esc(st.name)+' ('+esc(st.student_no||'-')+')'+(manualIds.has(Number(st.id))?' · 수동 점수 인정':'')+'</span>').join('')+'</div>':total?'<div class="ok">모든 학생이 제출했습니다.</div>':'<div class="muted">등록된 학생이 없습니다.</div>')+
    (manual.length?'<div class="muted" style="margin-top:6px">수동 점수 인정은 실제 답안 제출이 아니므로 미제출 명단에 표시됩니다.</div>':'')+'</div>';
}
function startTeacherExamMonitor(pane,sem,key,tab,entries){
  const anchor=entries[0]?.box;
  const valid=()=>!!anchor?.isConnected&&teacherCourse===key&&Number(selectedSemester()?.id)===Number(sem.id)&&currentTeacherTab===tab&&!pane.classList.contains('hidden')&&!$('#teacherSection')?.classList.contains('hidden')&&!$('#teacherApp')?.classList.contains('hidden');
  const byId=new Map(entries.map(e=>[String(e.id),e]));
  let revision=0,polling=false;
  function paint(e,snapshot){
    if(!valid()||!e.box.isConnected)return;
    e.status.textContent=(e.closed?'제출 마감됨 · ':'')+'답안 제출 '+snapshot.submitted+'/'+snapshot.total+'명'+(snapshot.manual.length?' · 수동 점수 인정 '+snapshot.manual.length+'명':'');
    e.needsRetry=false;
    if(e.shown){const html=examMissingHtml(snapshot,!e.closed);if(e.lastHtml!==html){e.box.innerHTML=html;e.lastHtml=html;}}
    if(snapshot.submitted||snapshot.manual.length){const input=e.status.closest('.card')?.querySelector('[data-qcount]');if(input)input.disabled=true;}
  }
  async function refresh(ids){
    if(!valid())throw Error('현재 시험 화면이 아닙니다.');
    const rev=++revision;
    try{
      const results=await readTeacherExamLive(sem.id,key,tab,ids);
      if(!valid())throw Error('시험 화면이 변경됐습니다.');
      // A newer read may be in flight; do not repaint with stale data.
      if(rev===revision)for(const [id,x] of results){const e=byId.get(id);if(e)paint(e,x);}
      return results;
    }catch(err){
      if(valid()&&rev===revision)for(const id of ids){
        const e=byId.get(String(id));if(!e)continue;
        e.needsRetry=true;e.status.textContent='제출현황 확인 실패';
        if(e.shown){e.lastHtml=null;e.box.innerHTML='<div class="bad">제출현황 확인 실패 · 다시 조회합니다.</div>';}
      }
      throw err;
    }
  }
  async function tick(){
    if(!valid())return;
    const ids=entries.filter(e=>e.needsRetry||(!e.closed&&(e.open||e.shown))).map(e=>e.id);
    if(ids.length&&!document.hidden&&!polling){polling=true;try{await refresh(ids);}catch(e){}finally{polling=false;}}
    if(valid())setTimeout(tick,2000);
  }
  for(const e of entries){
    e.shown=tab==='final'||e.open||e.closed;
    e.needsRetry=true;
    if(e.shown)e.box.textContent='제출현황 확인 중…';
  }
  void (async()=>{try{await refresh(entries.map(e=>e.id));}catch(err){}if(valid())setTimeout(tick,2000);})();
  return {
    async fresh(id){const e=byId.get(String(id));if(e)e.shown=true;const r=await refresh([id]);return r.get(String(id));},
    opened(id,open){const e=byId.get(String(id));if(!e||e.closed)return;e.open=open;if(open)e.shown=true;void refresh([id]).catch(()=>{});}
  };
}
async function renderTeacherQuiz(){
  if(!isChinese(teacherCourse)){currentTeacherTab='midterm';switchTeacherPane('midterm');return renderTeacherMidterm()}
  const pane=$('#tquiz'),sem=selectedSemester(),key=teacherCourse,p=cPrefix(key);
  const stillSelected=()=>teacherCourse===key&&Number(selectedSemester()?.id)===Number(sem.id)&&currentTeacherTab==='quiz';
  pane.innerHTML='<div class="card">'+quizLabel(key)+' 불러오는 중…</div>';
  let {data:qs,error}=await sb.from(`${p}_quizzes`).select('*').eq('semester_id',sem.id).order('round');
  if(error){pane.innerHTML=`<div class="card bad">${esc(error.message)}</div>`;return}
  if(!stillSelected())return;
  // A new semester/course starts with round 1, with the same separate controls as all later rounds.
  // Never alter any existing rounds or their submission/closure data.
  if(!qs?.length){
    const initial=await sb.from(`${p}_quizzes`).insert({semester_id:sem.id,round:1,answer_key:['A','A','A','A','A'],is_open:false,is_closed:false,counted:true,scheduled_week:1});
    if(initial.error){
      // If another session created round 1 at the same time, read again before reporting failure.
      const retry=await sb.from(`${p}_quizzes`).select('*').eq('semester_id',sem.id).order('round');
      if(retry.error||!retry.data?.length){pane.innerHTML=`<div class="card bad">제1차 ${quizLabel(key)} 생성 실패: ${esc(initial.error.message)}. 데이터베이스 권한을 확인해주세요.</div>`;return}
      qs=retry.data;
    }else{
      const reread=await sb.from(`${p}_quizzes`).select('*').eq('semester_id',sem.id).order('round');
      if(reread.error){pane.innerHTML=`<div class="card bad">${esc(reread.error.message)}</div>`;return}
      qs=reread.data||[];
    }
  }
  if(!stillSelected())return;
  // A quiz may be prepared before the week in which it is actually administered.
  // For both small classes the teacher can set an explicit teaching week; the database uses it
  // to decide which following week's homework is automatically recognized.
  function quizDisplayWeek(q){
    if(Number(q.scheduled_week)>=1 && Number(q.scheduled_week)<=15)return Number(q.scheduled_week);
    return listeningWeekForDate(courseWeek1Dates[teacherCourse],q.created_at)||1;
  }
  qs=(qs||[]).map(q=>({...q,_display_week:quizDisplayWeek(q)}));
  const maxRound=(qs||[]).reduce((m,q)=>Math.max(m,q.round),0);
  pane.innerHTML=`<div class="card"><div class="row"><div><h3 class="section-title">${esc(courseLabel(teacherCourse))} ${quizLabel(key)}</h3><div class="muted">각 시험이 끝날 때마다 해당 차수의 <b>답안 제출 마감</b>을 눌러주세요. 마감 전에는 학생에게 점수·정답이 공개되지 않습니다.</div></div><button id="addQuizBtn" class="primary">제${maxRound+1}차 추가</button></div></div>${(isChinese(teacherCourse)?'<div class="notice"><b>차수별 과제물 인정</b>: 답안 마감 후 해당 차수 만점자는 자동 제출 완료됩니다. 나머지는 과제 메뉴에서 해당 차수 QR로 검사합니다. 실시 주차는 과제 인정에 영향을 주지 않습니다.</div>':'')}${(qs||[]).map(q=>quizEditor(q,null,null)).join('')||'<div class="card muted">아직 만든 '+quizLabel(key)+(key==='chinese2'?'이':'가')+' 없습니다.</div>'}`;
  pane.insertAdjacentHTML('afterbegin',semesterAnswerCopyPanel(sem));bindSemesterAnswerCopy(pane,sem);
  // 제N차를 중복 클릭해서 같은 차수를 여러 번 추가하지 않도록 대기 상태를 표시한다.
  // 활성 학기의 새 회차는 오늘의 수업 주차를 기본값으로 사용한다.
  // 비활성 학기 또는 개강일 미설정 시 직전 회차를 참고하고, 교수자가 직접 선택할 수 있다.
  $('#addQuizBtn').onclick=async()=>{
    const btn=$('#addQuizBtn');if(btn.disabled)return;
    const previousWeek=(qs||[]).length?Number(qs[qs.length-1]._display_week)||1:1;
    const nextRound=maxRound+1, defaultWeek=(sem.is_active?listeningWeekForDate(courseWeek1Dates[teacherCourse],new Date()):null)||previousWeek;
    btn.disabled=true;btn.textContent='추가 중…';
    try{
      const row={semester_id:sem.id,round:nextRound,answer_key:['A','A','A','A','A'],is_open:false,is_closed:false,counted:true,scheduled_week:defaultWeek};
      const {error}=await sb.from(`${p}_quizzes`).insert(row);
      if(error)throw error;
      publishLive(sem.id,teacherCourse,'quiz');
      await renderTeacherQuiz();
    }catch(e){alert(`제${nextRound}차 ${quizLabel(key)} 추가 실패: ${e?.message||String(e)}`);btn.disabled=false;btn.textContent=`제${nextRound}차 추가`}
  };
  let monitor;
  bindMCQuestionCounts(pane);
  pane.querySelectorAll('[data-save-quiz]').forEach(btn=>btn.onclick=async()=>{
    if(btn.disabled)return;
    const id=Number(btn.dataset.saveQuiz),card=btn.closest('.card');btn.disabled=true;
    try{
      const changes={...readMCSettings(card,qs.find(q=>Number(q.id)===id)?.answer_key.length),counted:card.querySelector('[data-qcounted]').checked,scheduled_week:Number(card.querySelector('[data-qweek]').value)};
      const {error}=await sb.from(`${p}_quizzes`).update(changes).eq('semester_id',sem.id).eq('id',id);if(error)throw error;
      if(changes.is_open)card.querySelector('[data-qcount]').disabled=true;
      msg(card.querySelector('[data-mc-msg]'),'설정 저장 완료',true);monitor?.opened(id,changes.is_open);publishLive(sem.id,key,'quiz');
    }catch(e){msg(card.querySelector('[data-mc-msg]'),e?.message||'설정 저장 실패')}
    finally{btn.disabled=false}
  });
  const entries=(qs||[]).map(q=>({id:q.id,open:!!q.is_open,closed:!!q.is_closed,box:pane.querySelector('[id="missingQuiz'+q.id+'"]'),status:pane.querySelector('[data-qstatus="'+q.id+'"]')}));
  monitor=startTeacherExamMonitor(pane,sem,key,'quiz',entries);
  pane.querySelectorAll('[data-close-quiz]').forEach(btn=>btn.onclick=async()=>{
    if(btn.disabled)return;
    const qid=Number(btn.dataset.closeQuiz),round=Number(btn.dataset.round);
    btn.disabled=true;
    try{
      const snap=await monitor.fresh(qid);
      if(!stillSelected()||!btn.isConnected)return;
      if(!confirm('제'+round+'차 답안 제출을 마감할까요?\n현재 제출 '+snap.submitted+'/'+snap.total+'명 · 미제출 '+snap.missing.length+'명\n마감 후에는 추가 제출할 수 없습니다.'))return;
      const {data,error}=await sb.rpc(p+'_close_quiz',{p_semester_id:sem.id,p_quiz_id:qid});
      if(error||!data?.ok)throw Error(data?.message||error?.message||'마감 실패');
      publishLive(sem.id,key,'quiz');if(stillSelected())await renderTeacherQuiz();
    }catch(e){alert(e?.message||String(e));}finally{btn.disabled=false;}
  });
}
// Shared multiple-choice editor for small-course listening and final exams.
function quizEditor(q,submitted,total,isFinal=false){
  const count=q.answer_key.length,vals=Array.from({length:20},(_,i)=>q.answer_key[i]||'A');
  const label=isFinal?'기말고사':`제${q.round}차`,locked=!!(q.is_open||q.is_closed||Number(submitted)>0);
  const status=(q.is_closed?'제출 마감됨 · ':'')+(submitted==null?'제출현황 확인 중…':`답안 제출 ${submitted}/${total}`);
  return `<div class="card"><div class="row"><div><h3 style="margin:0">${label}</h3>${isFinal?'<div class="muted">객관식 · 기말 성적 30점 환산</div>':''}</div><div class="toolbar"><b data-qstatus="${q.id}">${status}</b>${q.is_closed?'':`<button data-close-quiz="${q.id}" data-round="${q.round||1}" class="danger">${label} 답안 제출 마감</button>`}</div></div><div id="missingQuiz${q.id}" style="margin-top:8px"></div><div class="toolbar" style="margin-top:10px">${isFinal?'':`<label>실시 주차 (참고용)<select data-qweek>${weekOpts(q._display_week)}</select></label>`}<label>문항 수<select data-qcount ${locked?'disabled':''}>${(isFinal?[20]:[...new Set([5,6,count])].sort((a,b)=>a-b)).map(n=>`<option value="${n}" ${n===count?'selected':''}>${n}문항</option>`).join('')}</select></label><label style="display:flex;align-items:center;gap:6px"><input data-qopen type="checkbox" style="width:auto;min-height:auto" ${q.is_open?'checked':''} ${q.is_closed?'disabled':''}> 학생에게 공개</label>${isFinal?'':`<label style="display:flex;align-items:center;gap:6px"><input data-qcounted type="checkbox" style="width:auto;min-height:auto" ${q.counted?'checked':''}> 중간고사 반영</label>`}</div><div class="ansgrid" style="margin-top:10px">${vals.map((a,i)=>`<label data-mc-answer-row style="${i>=count?'display:none':''}">${i+1}번<select data-qans ${i>=count?'disabled':''}>${['A','B','C','D'].map(c=>`<option ${a===c?'selected':''}>${c}</option>`).join('')}</select></label>`).join('')}</div><button data-save-quiz="${q.id}" class="primary" style="margin-top:10px">설정 저장</button><div data-mc-msg class="muted" style="margin-top:8px"></div></div>`
}
function bindMCQuestionCounts(pane){
  pane.querySelectorAll('[data-qcount]').forEach(sel=>{sel.onchange=()=>{
    const card=sel.closest('.card'),n=Number(sel.value);
    card.querySelectorAll('[data-mc-answer-row]').forEach((row,i)=>{row.style.display=i<n?'':'none';row.querySelector('select').disabled=i>=n;});
  }});
}
function readMCSettings(card,existingCount=null,isFinal=false){
  const n=Number(card.querySelector('[data-qcount]').value);
  if(isFinal&&n!==20)throw Error('기말고사는 20문항이어야 합니다.');
  if(!isFinal&&(!Number.isInteger(n)||(![5,6].includes(n)&&n!==existingCount)))throw Error(quizLabel(teacherCourse)+(teacherCourse==='chinese2'?'은':'는')+' 5~6문항이어야 합니다. 기존 문항 수는 그대로 보존할 수 있습니다.');
  return {answer_key:[...card.querySelectorAll('[data-qans]')].slice(0,n).map(x=>x.value),is_open:card.querySelector('[data-qopen]').checked};
}
async function renderTeacherFinal(){if(isChinese(teacherCourse))return renderTeacherChineseFinal();return renderTeacherLargeFinal()}
async function renderTeacherChinese2Final(){
  const pane=$('#tfinal'),sem=selectedSemester(),key=teacherCourse,p=cPrefix(key);
  let [{data:f,error},{data:roster},{data:subs}]=await Promise.all([
    sb.from(`${p}_final_exam`).select('*').eq('semester_id',sem.id).maybeSingle(),
    sb.from(`${p}_students`).select('id,student_no,name').eq('semester_id',sem.id).order('student_no'),
    sb.from(`${p}_final_submissions`).select('student_id,submitted_at').eq('semester_id',sem.id)
  ]);
  if(error){pane.innerHTML=`<div class="card bad">${esc(error.message)}</div>`;return}
  if(!f){const d=['A','B','C','D','A','B','C','D','A','B','C','D','A','B','C','D','A','B','C','D'];await sb.from(`${p}_final_exam`).insert({semester_id:sem.id,answer_key:d,is_open:false,is_closed:false});f={semester_id:sem.id,answer_key:d,is_open:false,is_closed:false}}
  if(teacherCourse!==key||Number(selectedSemester()?.id)!==Number(sem.id)||currentTeacherTab!=='final')return;
  const done=new Set((subs||[]).map(x=>Number(x.student_id))),missing=(roster||[]).filter(st=>!done.has(Number(st.id))),submitted=done.size,total=(roster||[]).length;
  pane.innerHTML=`<div class="card"><div class="row"><div><h3 class="section-title">${esc(courseLabel(teacherCourse))} 기말고사</h3><div class="muted">20문항 × 1점 → 30점 환산</div></div><div class="toolbar"><b id="finalLiveStatus">제출현황 확인 중…</b>${f.is_closed?'':`<button id="closeFinal" class="danger">기말고사 답안 제출 마감</button>`}</div></div><div id="finalMissing" style="margin-top:8px"></div><div class="notice" style="margin-top:10px"><b>학생 노트북 접속 주소</b><br><a href="${STUDENT_SITE_URL}" target="_blank" rel="noopener">${STUDENT_SITE_URL}</a><br>Chrome/Edge → 교수자 학생접속 QR 주소 → 학생 → 학번+이름 로그인 → 기말고사</div><label style="display:flex;align-items:center;gap:6px;margin-top:10px"><input id="finalOpen" type="checkbox" style="width:auto;min-height:auto" ${f.is_open?'checked':''} ${f.is_closed?'disabled':''}> 학생에게 공개</label><div class="ansgrid" style="margin-top:10px">${f.answer_key.map((a,i)=>`<label>${i+1}번<select data-fans>${['A','B','C','D'].map(c=>`<option ${a===c?'selected':''}>${c}</option>`).join('')}</select></label>`).join('')}</div><button id="saveFinal" class="primary" style="margin-top:10px">20문항 정답·공개 설정 저장</button><div id="finalMsg" class="muted" style="margin-top:8px"></div></div>`;
  pane.insertAdjacentHTML('afterbegin',semesterAnswerCopyPanel(sem,true));bindSemesterAnswerCopy(pane,sem,true);
  const monitor=startTeacherExamMonitor(pane,sem,key,'final',[{id:'final',open:!!f.is_open,closed:!!f.is_closed,box:pane.querySelector('#finalMissing'),status:pane.querySelector('#finalLiveStatus')}]);
  const close=pane.querySelector('#closeFinal');if(close)close.onclick=async()=>{
    if(close.disabled)return;close.disabled=true;
    try{const snap=await monitor.fresh('final');if(!close.isConnected||teacherCourse!==key||Number(selectedSemester()?.id)!==Number(sem.id)||currentTeacherTab!=='final')return;
      if(!confirm('기말고사 답안 제출을 마감할까요?\n현재 제출 '+snap.submitted+'/'+snap.total+'명 · 미제출 '+snap.missing.length+'명\n마감 후에는 추가 제출할 수 없습니다.'))return;
      const {data,error}=await sb.rpc(p+'_close_final',{p_semester_id:sem.id});if(error||!data?.ok)throw Error(data?.message||error?.message||'마감 실패');
      publishLive(sem.id,key,'final');if(close.isConnected)await renderTeacherChineseFinal();
    }catch(e){alert(e?.message||String(e));}finally{close.disabled=false;}
  };
  $('#saveFinal').onclick=async()=>{const answer_key=[...pane.querySelectorAll('[data-fans]')].map(x=>x.value),is_open=$('#finalOpen').checked;const {error}=await sb.from(`${p}_final_exam`).upsert({semester_id:sem.id,answer_key,is_open},{onConflict:'semester_id'});if(error)msg($('#finalMsg'),error.message);else{msg($('#finalMsg'),'기말고사 설정을 저장했습니다.',true);monitor.opened('final',is_open);publishLive(sem.id,key,'final')}}
}
async function renderTeacherChineseFinal(){
  if(teacherCourse==='chinese2')return renderTeacherChinese2Final();
  const pane=$('#tfinal'),sem=selectedSemester(),key=teacherCourse,p=cPrefix(key);
  const [fr,rr,sr]=await Promise.all([
    sb.from(`${p}_final_exam`).select('*').eq('semester_id',sem.id).maybeSingle(),
    sb.from(`${p}_students`).select('id,student_no,name').eq('semester_id',sem.id).order('student_no'),
    sb.from(`${p}_final_submissions`).select('student_id,submitted_at').eq('semester_id',sem.id)
  ]);
  const err=fr.error||rr.error||sr.error;
  if(err){pane.innerHTML=`<div class="card bad">${esc(err.message)}</div>`;return}
  let f=fr.data;
  if(!f){
    const answer_key=Array.from({length:20},(_,i)=>['A','B','C','D'][i%4]);
    const {error}=await sb.from(`${p}_final_exam`).insert({semester_id:sem.id,answer_key,is_open:false,is_closed:false});
    if(error){pane.innerHTML=`<div class="card bad">${esc(error.message)}</div>`;return}
    f={semester_id:sem.id,answer_key,is_open:false,is_closed:false};
  }
  if(teacherCourse!==key||Number(selectedSemester()?.id)!==Number(sem.id)||currentTeacherTab!=='final')return;
  const roster=rr.data||[],done=new Set((sr.data||[]).map(x=>Number(x.student_id))),submitted=done.size,total=roster.length;
  pane.innerHTML=`<div class="card"><h3 class="section-title">${esc(courseLabel(key))} 기말고사</h3><div class="muted">듣기평가와 동일한 휴대전화 객관식 시험 · 교수자 마감 후 결과 공개</div></div>`+quizEditor({...f,id:'final'},submitted,total,true);
  bindMCQuestionCounts(pane);
  const monitor=startTeacherExamMonitor(pane,sem,key,'final',[{id:'final',open:!!f.is_open,closed:!!f.is_closed,box:pane.querySelector('#missingQuizfinal'),status:pane.querySelector('[data-qstatus="final"]')}]);
  const close=pane.querySelector('[data-close-quiz]');
  if(close)close.onclick=async()=>{
    if(close.disabled)return;close.disabled=true;
    try{
      const snap=await monitor.fresh('final');if(!close.isConnected||teacherCourse!==key||Number(selectedSemester()?.id)!==Number(sem.id)||currentTeacherTab!=='final')return;
      if(!confirm('기말고사 답안 제출을 마감할까요?\n현재 제출 '+snap.submitted+'/'+snap.total+'명 · 미제출 '+snap.missing.length+'명\n마감 후에는 추가 제출할 수 없습니다.'))return;
      const {data,error}=await sb.rpc(`${p}_close_final`,{p_semester_id:sem.id});if(error||!data?.ok)throw Error(data?.message||error?.message||'마감 실패');
      publishLive(sem.id,key,'final');await renderTeacherChineseFinal();
    }catch(e){alert(e?.message||'마감 실패')}finally{close.disabled=false}
  };
  const save=pane.querySelector('[data-save-quiz]');
  save.onclick=async()=>{
    if(save.disabled)return;save.disabled=true;
    const card=save.closest('.card');
    try{
      const changes=readMCSettings(card,null,true);
      const {error}=await sb.from(`${p}_final_exam`).update(changes).eq('semester_id',sem.id);if(error)throw error;
      if(changes.is_open)card.querySelector('[data-qcount]').disabled=true;
      msg(card.querySelector('[data-mc-msg]'),'설정 저장 완료',true);monitor.opened('final',changes.is_open);publishLive(sem.id,key,'final');
    }catch(e){msg(card.querySelector('[data-mc-msg]'),e?.message||'설정 저장 실패')}finally{save.disabled=false}
  };
}
// Bulk essay copying is limited to the same course slot in an earlier/other semester.
function prepareEssayCopyQuestions(questions){
  if(!Array.isArray(questions)||!questions.length)throw Error('원본 학기에 저장된 문제가 없습니다.');
  const copy=questions.map((q,i)=>({id:'qcopy'+Date.now()+'_'+i,prompt:q.prompt,max_score:Number(q.max_score),criteria:q.criteria||''}));
  if(copy.some(q=>typeof q.prompt!=='string'||!q.prompt.trim()||!Number.isFinite(q.max_score)||q.max_score<0||q.max_score>30||typeof q.criteria!=='string')||Math.abs(copy.reduce((sum,q)=>sum+q.max_score,0)-30)>0.001)throw Error('원본 문제 또는 배점 합계(30점)를 먼저 확인하세요.');
  return copy;
}
async function readEssayCopyTarget(semesterId,slot){
  const [exam,subs]=await Promise.all([
    sb.from('lg_final_exam').select('questions,is_open,is_closed,results_published,updated_at').eq('semester_id',semesterId).eq('slot',slot).maybeSingle(),
    sb.from('lg_final_submissions').select('student_id',{count:'exact',head:true}).eq('semester_id',semesterId).eq('slot',slot)
  ]);
  if(exam.error||subs.error)throw exam.error||subs.error;
  if(subs.count!==0||exam.data?.is_open||exam.data?.is_closed||exam.data?.results_published)throw Error('대상 기말고사가 공개·마감됐거나 답안/성적 기록이 있어 복사할 수 없습니다.');
  return exam.data;
}
function bindEssayBulkCopy(pane,sem,key,slot){
  const btn=pane.querySelector('#copyEssayAll'),selector=pane.querySelector('#essaySourceSemester');
  if(!btn||!selector)return;
  const active=()=>btn.isConnected&&teacherCourse===key&&Number(selectedSemester()?.id)===Number(sem.id)&&currentTeacherTab==='final';
  btn.onclick=async()=>{
    if(btn.disabled||!active())return;
    const source=semesters.find(s=>Number(s.id)===Number(selector.value));
    if(!source||Number(source.id)===Number(sem.id)){alert('복사할 원본 학기를 선택하세요.');return;}
    btn.disabled=true;
    try{
      const [src,target]=await Promise.all([
        sb.from('lg_final_exam').select('questions').eq('semester_id',source.id).eq('slot',slot).maybeSingle(),
        readEssayCopyTarget(sem.id,slot)
      ]);
      if(src.error)throw src.error;
      const questions=prepareEssayCopyQuestions(src.data?.questions);
      if(!active()||Number(selector.value)!==Number(source.id))return;
      const summary=courseLabel(key)+' · '+source.name+' → '+sem.name+'\n전체 '+questions.length+'문제 / 30점 / 정답·채점 기준\n기존 문제 및 저장하지 않은 편집 내용은 교체됩니다. 복사 후 학생 비공개 상태이며 답안과 성적은 복사하지 않습니다.';
      if(!confirm(summary+'\n전체 복사할까요?')||!active())return;
      const current=await readEssayCopyTarget(sem.id,slot);
      if(JSON.stringify(current)!==JSON.stringify(target))throw Error('대상 시험 설정이 변경되었습니다. 다시 확인한 후 복사하세요.');
      if(!active()||Number(selector.value)!==Number(source.id))return;
      const row={questions,is_open:false,access_code:'',updated_at:new Date().toISOString()};
      let result;
      if(!target){
        result=await sb.from('lg_final_exam').insert({semester_id:sem.id,slot,...row,is_closed:false,results_published:false}).select('semester_id');
      }else{
        let query=sb.from('lg_final_exam').update(row).eq('semester_id',sem.id).eq('slot',slot);
        for(const field of ['is_open','is_closed','results_published','updated_at']){
          query=target[field]==null?query.is(field,null):query.eq(field,target[field]);
        }
        result=await query.select('semester_id');
      }
      if(result.error||result.data?.length!==1)throw result.error||Error('대상 시험의 상태가 변경되어 복사를 중단했습니다.');
      alert('기말고사 전체 복사 완료: '+questions.length+'문제 / 30점. 학생에게 비공개 상태입니다.');
      if(active())await renderTeacherLargeFinal();
    }catch(e){alert('복사 중단: '+(e?.message||String(e)));}
    finally{btn.disabled=false;}
  };
}
async function renderTeacherLargeFinal(){
  const pane=$('#tfinal'),sem=selectedSemester(),key=teacherCourse,sl=course(key).slot;
  const [examResult,subsResult,rosterResult]=await Promise.all([
    sb.from('lg_final_exam').select('*').eq('semester_id',sem.id).eq('slot',sl).maybeSingle(),
    sb.from('lg_final_submissions').select('*').eq('semester_id',sem.id).eq('slot',sl),
    sb.from('lg_students').select('id,student_no,name').eq('semester_id',sem.id).eq('slot',sl).order('student_no')
  ]);
  if(teacherCourse!==key||Number(selectedSemester()?.id)!==Number(sem.id)||currentTeacherTab!=='final')return;
  const loadError=examResult.error||subsResult.error||rosterResult.error;
  if(loadError){pane.innerHTML='<div class="card bad">'+esc(loadError.message)+'</div>';return;}
  const {data:ex}=examResult,{data:subs}=subsResult,{data:roster}=rosterResult;
  const copyLocked=!!(ex?.is_closed||ex?.is_open||ex?.results_published||subs?.length);
  const questions=(ex?.questions?.length?ex.questions:[{id:'q1',prompt:'',max_score:30,criteria:''}]),subMap=new Map((subs||[]).map(x=>[x.student_id,x]));
  const submittedRows=(subs||[]).filter(x=>x.is_submitted),submittedIds=new Set(submittedRows.map(x=>Number(x.student_id))),missing=(roster||[]).filter(st=>!submittedIds.has(Number(st.id))),submitted=submittedIds.size,total=(roster||[]).length;
  pane.innerHTML=`<div class="card"><div class="row"><div><h3 class="section-title">${esc(courseLabel(teacherCourse))} 논술형 기말고사</h3><div class="muted">문제 수는 자유 · 전체 배점 합계는 30점</div></div><div class="toolbar"><b id="essayLiveStatus">제출현황 확인 중…</b>${ex?.is_closed?'':`<button id="closeEssayFinal" class="danger">기말고사 답안 제출 마감</button>`}</div></div><div id="essayMissing" style="margin-top:8px"></div><div class="notice" style="margin-top:10px"><b>${esc(courseLabel(key))} · ${esc(sem.name)} 학생 노트북·태블릿 전용 접속 주소</b><br><span id="essayEntryLink" style="word-break:break-all">전용 주소 확인 중…</span><br><button id="copyEssayEntry" type="button" disabled>접속 주소 복사</button> <span id="essayEntryMsg" aria-live="polite"></span><br>이러닝 공지방에 전용 주소 게시 → 학생 클릭 → 학번+이름 로그인 → 기말고사<br></div><label style="display:flex;align-items:center;gap:6px;margin-top:10px"><input id="essayOpen" type="checkbox" style="width:auto;min-height:auto" ${ex?.is_open?'checked':''} ${ex?.is_closed?'disabled':''}> 학생에게 공개</label><div class="q"><b>이전 학기 문제 불러오기</b><div class="row"><select id="essaySourceSemester" ${copyLocked?'disabled':''}><option value="">학기 선택</option>${semesters.filter(x=>Number(x.id)!==Number(sem.id)).map(x=>`<option value="${Number(x.id)}">${esc(x.name)}</option>`).join('')}</select><button id="loadEssaySource" ${copyLocked?'disabled':''}>문제 목록 불러오기</button><button id="copyEssayAll" class="primary" ${copyLocked?'disabled':''}>전체 문제·채점 기준 복사</button></div><div id="essaySourceQuestions"></div><div class="muted">같은 과목의 문제·배점·채점 기준만 복사합니다. 전체 복사는 대상 학기에 비공개로 저장합니다. 공개·마감 또는 답안/성적 기록이 있는 시험은 복사할 수 없습니다.</div></div><div id="questionEditors" style="margin-top:12px"></div><div class="row"><button id="addEssayQ" ${ex?.is_closed?'disabled':''}>문제 추가</button><button id="saveEssayExam" class="primary" ${ex?.is_closed?'disabled':''}>문제·기준·공개 설정 저장</button></div><div id="essayTeacherMsg" class="muted" style="margin-top:8px"></div></div><div class="card"><div class="row"><div><h3 class="section-title">제출·채점 현황</h3><div class="muted">AI 점수는 제안점수이며 교수자가 최종 점수를 수정·확정할 수 있습니다.</div></div></div><div class="tablewrap"><table><thead><tr><th>학번</th><th>이름</th><th>제출</th><th>AI점수</th><th>교수자점수</th><th>반영점수</th><th>답안</th></tr></thead><tbody>${(roster||[]).map(s=>{const f=subMap.get(s.id);const applied=f?(f.teacher_score??f.ai_score??''):' ';return `<tr><td>${esc(s.student_no||'-')}</td><td>${esc(s.name)}</td><td>${f?.is_submitted?'✅':'-'}</td><td>${f?.ai_score??'-'}</td><td>${f?.teacher_score??'-'}</td><td><b>${applied===''?'-':applied}</b></td><td>${f?.is_submitted?`<button data-view-essay="${s.id}" class="smallbtn">답안 열람</button> <button data-manual-essay="${s.id}" class="smallbtn">채점 도구</button>`:'-'}</td></tr>`}).join('')}</tbody></table></div></div><div id="essayDetail"></div>`;
  const entryBox=pane.querySelector('#essayEntryLink'),copyEntry=pane.querySelector('#copyEssayEntry'),entryMsg=pane.querySelector('#essayEntryMsg');
  makeSemesterStudentUrl(sem.id,key).then(url=>{
    if(!entryBox.isConnected||teacherCourse!==key||Number(selectedSemester()?.id)!==Number(sem.id))return;
    const link=document.createElement('a');link.href=url.href;link.textContent=url.href;link.target='_blank';link.rel='noopener';entryBox.replaceChildren(link);
    copyEntry.disabled=false;copyEntry.onclick=async()=>{try{await navigator.clipboard.writeText(url.href);entryMsg.textContent='복사 완료';}catch(e){entryMsg.textContent='주소를 직접 선택하여 복사하세요.';}};
  }).catch(e=>{if(entryBox.isConnected)entryBox.textContent='전용 주소 확인 실패: '+(e?.message||'학생접속 QR 메뉴에서 확인하세요.');});
  const monitor=startTeacherExamMonitor(pane,sem,key,'final',[{id:'final',open:!!ex?.is_open,closed:!!ex?.is_closed,box:pane.querySelector('#essayMissing'),status:pane.querySelector('#essayLiveStatus')}]);
  const close=pane.querySelector('#closeEssayFinal');if(close)close.onclick=async()=>{
    if(close.disabled)return;close.disabled=true;
    try{const snap=await monitor.fresh('final');if(!close.isConnected||teacherCourse!==key||Number(selectedSemester()?.id)!==Number(sem.id)||currentTeacherTab!=='final')return;
      if(!confirm('기말고사 답안 제출을 마감할까요?\n현재 최종 제출 '+snap.submitted+'/'+snap.total+'명 · 미제출 '+snap.missing.length+'명\n마감 후에는 임시저장과 최종제출이 모두 차단됩니다.'))return;
      const {data,error}=await sb.rpc('lg_close_final',{p_semester_id:sem.id,p_slot:sl});if(error||!data?.ok)throw Error(data?.message||error?.message||'마감 실패');
      publishLive(sem.id,key,'final');if(close.isConnected)await renderTeacherLargeFinal();
    }catch(e){alert(e?.message||String(e));}finally{close.disabled=false;}
  };
  let editorQuestions=questions.map((q,i)=>({id:q.id||`q${i+1}`,prompt:q.prompt||'',max_score:Number(q.max_score||0),criteria:q.criteria||''}));
  const syncEditors=()=>{editorQuestions=editorQuestions.map((q,i)=>({...q,prompt:pane.querySelector('[data-prompt="'+i+'"]').value,max_score:Number(pane.querySelector('[data-max="'+i+'"]').value),criteria:pane.querySelector('[data-criteria="'+i+'"]').value}));};
  const drawEditors=()=>{const box=$('#questionEditors');box.innerHTML=editorQuestions.map((q,i)=>`<div class="q criteria"><div class="row"><b>문제 ${i+1}</b><button data-remove-q="${i}" class="smallbtn danger" ${editorQuestions.length===1||ex?.is_closed?'disabled':''}>삭제</button></div><label>문제<textarea data-prompt="${i}" ${ex?.is_closed?'disabled':''}>${esc(q.prompt)}</textarea></label><div class="grid g2"><label>배점<input data-max="${i}" type="number" min="0" max="30" step="0.5" value="${q.max_score}" ${ex?.is_closed?'disabled':''}></label><label>정답에 필요한 핵심 내용<textarea data-criteria="${i}" placeholder="AI가 반드시 확인할 핵심 내용, 개념, 논점 등을 구체적으로 입력하세요." ${ex?.is_closed?'disabled':''}>${esc(q.criteria)}</textarea></label></div></div>`).join('');box.querySelectorAll('[data-remove-q]').forEach(b=>b.onclick=()=>{syncEditors();editorQuestions.splice(Number(b.dataset.removeQ),1);drawEditors()})};drawEditors();
  $('#addEssayQ').onclick=()=>{syncEditors();editorQuestions.push({id:`q${Date.now()}`,prompt:'',max_score:0,criteria:''});drawEditors()};
  $('#loadEssaySource').onclick=async()=>{const source=pane.querySelector('#essaySourceSemester'),out=pane.querySelector('#essaySourceQuestions'),sid=Number(source.value);if(!sid||sid===Number(sem.id))return;out.textContent='불러오는 중…';const {data,error}=await sb.from('lg_final_exam').select('questions').eq('semester_id',sid).eq('slot',sl).maybeSingle();if(!out.isConnected||Number(source.value)!==sid)return;if(error){out.textContent=error.message;return}const qs=(data?.questions||[]).filter(q=>q.prompt);out.replaceChildren();if(!qs.length){out.textContent='저장된 문제가 없습니다.';return}qs.forEach((q,i)=>{const row=document.createElement('div'),btn=document.createElement('button');row.className='q';row.append(document.createTextNode((i+1)+'. '+q.prompt+' ('+q.max_score+'점) '));btn.textContent='이 문제 복사';btn.onclick=()=>{if(copyLocked)return;syncEditors();const copy={id:'q'+Date.now()+'_'+i,prompt:q.prompt,max_score:Number(q.max_score),criteria:q.criteria||''};const empty=editorQuestions.findIndex(x=>!x.prompt.trim()&&!x.criteria.trim());if(empty>=0)editorQuestions[empty]=copy;else editorQuestions.push(copy);pane.querySelector('#essayOpen').checked=false;drawEditors();msg(pane.querySelector('#essayTeacherMsg'),'문제를 불러왔습니다. 배점을 확인한 후 저장하세요.',true);};row.append(btn);out.append(row);});};
  bindEssayBulkCopy(pane,sem,key,sl);
  $('#saveEssayExam').onclick=async()=>{const qs=editorQuestions.map((q,i)=>({id:q.id||`q${i+1}`,prompt:$(`[data-prompt="${i}"]`).value.trim(),max_score:Number($(`[data-max="${i}"]`).value),criteria:$(`[data-criteria="${i}"]`).value.trim()}));if(qs.some(q=>!q.prompt)){msg($('#essayTeacherMsg'),'모든 문제 내용을 입력하세요.');return}const totalScore=qs.reduce((s,q)=>s+q.max_score,0);if(Math.abs(totalScore-30)>0.001){msg($('#essayTeacherMsg'),`배점 합계가 ${fmt(totalScore,1)}점입니다. 정확히 30점으로 맞춰주세요.`);return}const {error}=await sb.from('lg_final_exam').upsert({semester_id:sem.id,slot:sl,questions:qs,is_open:$('#essayOpen').checked,access_code:'',updated_at:new Date().toISOString()},{onConflict:'semester_id,slot'});if(error)msg($('#essayTeacherMsg'),error.message);else{msg($('#essayTeacherMsg'),'기말고사 문제와 채점 기준을 저장했습니다.',true);publishLive(sem.id,teacherCourse,'final');setTimeout(renderTeacherLargeFinal,500)}};
  pane.querySelectorAll('[data-view-essay]').forEach(b=>b.onclick=()=>{const id=Number(b.dataset.viewEssay),st=(roster||[]).find(x=>Number(x.id)===id),f=subMap.get(id)||subMap.get(String(id));if(st&&f?.is_submitted)openGradeOriginalAnswer({student_id:st.id,student_no:st.student_no,name:st.name,final_submitted:true},sem,sl,courseLabel(key),renderTeacherLargeFinal)});
  pane.querySelectorAll('[data-manual-essay]').forEach(b=>b.onclick=()=>showEssayDetail(Number(b.dataset.manualEssay),roster,subMap,questions,sem.id,sl));
}
// Display only the human-readable answer; never modify the stored answer or grading payload.
function visibleEssayAnswer(raw){
  const text=String(raw??'');
  const marker='\n\n[항목별 답안]\n';
  const at=text.lastIndexOf(marker);
  if(at<0)return text;
  try{
    const values=JSON.parse(text.slice(at+marker.length));
    if(values&&typeof values==='object'&&!Array.isArray(values)&&Object.keys(values).length&&Object.values(values).every(v=>typeof v==='string'))return text.slice(0,at);
  }catch(e){}
  return text;
}
function coloredEssayAnswer(raw,matches){const a=visibleEssayAnswer(raw);const ranges=[];for(const m of Array.isArray(matches)?matches:[]){if(typeof m?.text!=='string'||!m.text||!['exact','semantic'].includes(m.kind))continue;let i=a.indexOf(m.text);while(i>=0){ranges.push({start:i,end:i+m.text.length,kind:m.kind});i=a.indexOf(m.text,i+m.text.length)}}ranges.sort((x,y)=>x.start-y.start||y.end-x.end);let out='',pos=0;for(const r of ranges){if(r.start<pos)continue;out+=esc(a.slice(pos,r.start))+'<span style="color:'+(r.kind==='exact'?'#dc2626':'#2563eb')+'">'+esc(a.slice(r.start,r.end))+'</span>';pos=r.end}return out+esc(a.slice(pos))}
async function showEssayDetail(studentId,roster,subMap,questions,semId,sl,refresh=renderTeacherLargeFinal){const s=(roster||[]).find(x=>Number(x.id)===studentId),f=subMap.get(studentId);if(!s||!f)return;const feedback=f.ai_feedback||{};$('#essayDetail').innerHTML=`<div class="card"><div class="row"><div><h3 class="section-title">학번 ${esc(s.student_no||'-')} · ${esc(s.name)} 답안</h3><div class="muted">제출: ${f.submitted_at?new Date(f.submitted_at).toLocaleString():'-'}</div></div><button id="closeEssayDetail">닫기</button></div>${(questions||[]).map((q,i)=>`<div class="q"><div class="row"><b>${i+1}. ${esc(q.prompt)}</b><span class="badge">${feedback.questions?.[q.id]?.score??"-"} / ${q.max_score}점</span></div><div class="criteria"><b>교수자 채점 기준</b><div>${esc(q.criteria||'')}</div></div><div style="margin-top:10px;white-space:pre-wrap">${coloredEssayAnswer((f.answers||{})[q.id]||'',feedback.questions?.[q.id]?.matches)}</div></div>`).join('')}<div class="muted"><span style="color:#dc2626">빨간색: 핵심 표현 일치</span> · <span style="color:#2563eb">파란색: 의미 일치</span></div><div class="grid g2"><label>교수자 최종 점수 /30<input id="teacherFinalScore" type="number" min="0" max="30" step="0.25" value="${f.teacher_score??f.ai_score??''}"></label><div><div class="muted">AI 채점 점수</div><div class="score">${f.ai_score==null?'-':fmt(f.ai_score)} / 30</div></div></div>${f.ai_feedback?`<div class="q"><b>AI 평가 설명</b><pre style="white-space:pre-wrap;font-family:inherit">${esc(JSON.stringify(f.ai_feedback,null,2))}</pre></div>`:''}<div class="row"><div><button id="copyGradePacket">AI 채점용 내용 복사</button></div><button id="saveTeacherFinal" class="primary">점수 정정 저장</button></div><div id="essayGradeMsg" class="muted" style="margin-top:8px"></div></div>`;
  $('#closeEssayDetail').onclick=()=>$('#essayDetail').innerHTML='';
  $('#saveTeacherFinal').onclick=async()=>{const raw=$('#teacherFinalScore').value;if(raw===''){msg($('#essayGradeMsg'),'점수를 입력하세요.');return}const score=Number(raw);if(score<0||score>30){msg($('#essayGradeMsg'),'0~30점 사이로 입력하세요.');return}const {error}=await sb.from('lg_final_submissions').update({teacher_score:score,graded_at:new Date().toISOString()}).eq('semester_id',semId).eq('slot',sl).eq('student_id',studentId);if(error)msg($('#essayGradeMsg'),error.message);else{msg($('#essayGradeMsg'),'교수자 점수를 저장했습니다.',true);setTimeout(refresh,500)}};
  $('#copyGradePacket').onclick=async()=>{const text=`다음 논술형 기말고사 답안을 30점 만점으로 평가해 주세요. 교수자가 제시한 채점 기준의 내용 반영 정도와 정확성을 중심으로 판단하고, 문제별 점수와 총점을 제시하세요.\n\n${(questions||[]).map((q,i)=>`[문제 ${i+1} / ${q.max_score}점]\n${q.prompt}\n[채점 기준]\n${q.criteria}\n[학생 답안]\n${(f.answers||{})[q.id]||''}`).join('\n\n')}`;await navigator.clipboard.writeText(text);msg($('#essayGradeMsg'),'AI 채점용 내용을 복사했습니다.',true)};
}

async function renderTeacherHomework(){if(isChinese(teacherCourse))return renderTeacherChineseHomework();return renderTeacherLargeHomework()}
function drawClearHomeworkQR(box,url){
  box.innerHTML='';box.classList.add('clear-homework-qr');
  const stage=document.createElement('div');stage.style.cssText='position:absolute;visibility:hidden;pointer-events:none';box.append(stage);
  try{
    const qr=new QRCode(stage,{text:url,width:512,height:512,colorDark:'#000000',colorLight:'#ffffff',correctLevel:QRCode.CorrectLevel.L});
    const model=qr._oQRCode;if(!model||typeof model.getModuleCount!=='function')throw Error('QR 모듈 확인 실패');
    const n=model.getModuleCount(),quiet=4,side=n+quiet*2;
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 '+side+' '+side);svg.setAttribute('shape-rendering','crispEdges');svg.setAttribute('role','img');svg.setAttribute('aria-label','과제 제출 QR 코드');svg.style.cssText='display:block;width:100%;max-width:480px;height:auto;aspect-ratio:1;background:#fff';
    const bg=document.createElementNS(svg.namespaceURI,'rect');bg.setAttribute('width',side);bg.setAttribute('height',side);bg.setAttribute('fill','#fff');svg.append(bg);
    let d='';for(let r=0;r<n;r++)for(let c=0;c<n;c++)if(model.isDark(r,c))d+='M'+(c+quiet)+' '+(r+quiet)+'h1v1h-1z';
    const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',d);path.setAttribute('fill','#000');svg.append(path);box.replaceChildren(svg);
  }catch(e){box.replaceChildren();throw e}
}
async function refreshRecentHomework(box,key,sem,quiz=null){
 if(!box||!box.isConnected)return;const seq=(box._recentSeq||0)+1;box._recentSeq=seq;
 const {data,error}=await sb.rpc('teacher_recent_homework',{p_course:key,p_semester_id:sem,p_quiz_id:quiz});
 if(!box.isConnected||box._recentSeq!==seq)return;
 if(error){box.textContent='최근 인증 조회 실패 · 다음 갱신 때 재시도';return}
 const rows=Array.isArray(data)?data:[];box.innerHTML='<h3 class="section-title">최근 과제 QR 인증 (최대 10명)</h3><div class="muted">교수자·조교 공통 기록 · 이름과 실제 제출 학생을 대조하세요.</div>'+ (rows.length?rows.map((r,i)=>'<div class="q" style="margin:5px 0"><div style="font-size:'+(i===0?'22':'16')+'px;color:#15803d;font-weight:700">'+esc(r.name)+' · 제출 완료</div><div>'+esc(r.student_no||'-')+' · '+esc(new Date(r.confirmed_at).toLocaleTimeString())+'</div></div>').join(''):'<div class="muted">아직 인증 기록이 없습니다.</div>');
}
async function renderTeacherChineseHomework(){
  const pane=$('#thomework'),sem=selectedSemester(),key=teacherCourse;
  if(!sem)return;
  pane.innerHTML=`<div class="card"><div class="row"><h3 class="section-title">${esc(courseLabel(key))} 차수별 과제물 검사</h3><button id="roundHwRefresh">현황 새로고침</button></div><div class="notice">마감된 각 ${quizLabel(key)}의 만점자는 자동 제출 완료됩니다. 나머지 학생은 실물 과제 검사 후 해당 차수 QR을 촬영합니다. 검사는 교수자가 종료할 때까지 계속되며 QR은 15초마다 자동 갱신됩니다. 검사 재개 시 새 QR이 발급되고 이전 QR은 사용할 수 없습니다.</div><div id="roundHwRows" style="margin-top:10px">현황 확인 중…</div><div id="roundHwQR" style="margin-top:12px"></div><div id="roundHwMsg" class="muted"></div></div>`;
  const box=$('#roundHwRows'),qrBox=$('#roundHwQR'),message=$('#roundHwMsg');
  let activeQuiz=null,busy=false,request=0,qrPolling=false,activeUrl=null,shownRoundUrl='',tick=0;
  const valid=()=>$('#roundHwRows')===box&&teacherCourse===key&&Number(selectedSemester()?.id)===Number(sem.id)&&currentTeacherTab==='homework';
  async function load(){
    const seq=++request;
    const {data,error}=await sb.rpc('sm_round_homework_teacher',{p_course:key,p_semester_id:sem.id});
    if(!valid()||seq!==request)return;
    if(error||!data?.ok){msg(message,error?.message||data?.message||'현황 확인 실패');return}
    const rows=data.rows||[];
    if(activeQuiz!==null)await refreshRecentHomework(qrBox.querySelector('[data-recent-hw]'),key,sem.id,activeQuiz);
    if(!valid()||seq!==request)return;
    box.innerHTML=rows.length?rows.map(r=>`<div class="q"><div class="row"><div><b>제${r.round}차 과제물</b><div class="muted">자동 ${r.auto_count}명 · QR/기존 인정 ${r.qr_count}명 · 미제출 ${r.pending_count}명 / 전체 ${r.total_students}명 · ${r.qr_open?'검사 중':'검사 대기'}</div></div><button class="primary" data-round-qr="${r.quiz_id}" data-round-no="${r.round}">${r.qr_open?'QR 다시 보기':'QR 검사 시작'}</button></div></div>`).join(''):'<div class="muted">마감된 성적 반영 '+quizLabel(key)+(key==='chinese2'?'이':'가')+' 없습니다.</div>';
    box.querySelectorAll('[data-round-qr]').forEach(btn=>btn.onclick=()=>openQR(Number(btn.dataset.roundQr),Number(btn.dataset.roundNo),btn));
  }
  async function refreshRoundQR(){
    if(!valid()||busy||qrPolling||activeQuiz===null||!activeUrl)return;
    const id=activeQuiz;qrPolling=true;
    try{
      const {data,error}=await sb.rpc('sm_round_homework_qr',{p_course:key,p_semester_id:sem.id,p_quiz_id:id});
      if(!valid()||busy||activeQuiz!==id)return;
      if(error||!data?.ok){$('#roundHwImg')?.replaceChildren();shownRoundUrl='';msg(message,'QR 갱신 실패 · 잠시 후 다시 시도합니다.');return;}
      if(!data.active){activeQuiz=null;activeUrl=null;shownRoundUrl='';qrBox.innerHTML='';msg(message,'QR 검사가 종료되었습니다.');await load();return;}
      const url=new URL(activeUrl);url.searchParams.set('roundqr',data.token);
      if(shownRoundUrl!==url.href){drawClearHomeworkQR($('#roundHwImg'),url.href);shownRoundUrl=url.href;msg(message,'15초마다 새 QR로 자동 갱신됩니다.',true);}
    }catch(e){if(valid()&&activeQuiz===id){$('#roundHwImg')?.replaceChildren();shownRoundUrl='';msg(message,e?.message||'QR 갱신 실패');}}
    finally{qrPolling=false;}
  }
  async function openQR(id,round,btn){
    if(busy||!valid())return;busy=true;btn.disabled=true;
    try{
      const url=await makeSemesterStudentUrl(sem.id,key);
      if(!valid())return;
      const {data,error}=await sb.rpc('sm_round_homework_gate',{p_course:key,p_semester_id:sem.id,p_quiz_id:id,p_open:true});
      if(!valid())return;
      if(error||!data?.ok||!data.token)throw Error(error?.message||data?.message||'QR 생성 실패');
      activeQuiz=id;url.searchParams.set('hwround',String(id));activeUrl=url.href;url.searchParams.set('roundqr',data.token);
      qrBox.innerHTML=`<div class="q"><div class="row"><b>제${round}차 과제물 검사 QR</b><button id="stopRoundHw" class="danger">QR 검사 종료</button></div><div id="roundHwImg" class="qrbox" style="margin-top:8px"></div><div class="muted">카메라로 직접 인식 · 해당 차수만 인정 · 15초마다 자동 갱신</div><div data-recent-hw class="q"></div></div>`;
      drawClearHomeworkQR($('#roundHwImg'),url.href);shownRoundUrl=url.href;
      $('#stopRoundHw').onclick=async()=>{
        if(busy||!valid())return;busy=true;
        const stop=$('#stopRoundHw');stop.disabled=true;
        try{
          const {data:r,error:e}=await sb.rpc('sm_round_homework_gate',{p_course:key,p_semester_id:sem.id,p_quiz_id:id,p_open:false});
          if(!valid())return;
          if(e||!r?.ok){msg(message,e?.message||r?.message||'QR 종료 실패');return}
          activeQuiz=null;activeUrl=null;shownRoundUrl='';qrBox.innerHTML='';msg(message,`제${round}차 QR 검사를 종료했습니다. 재개 시 새 QR이 발급됩니다.`,true);await load();
        }catch(e){if(valid())msg(message,e?.message||'QR 종료 실패')}
        finally{busy=false;if(stop.isConnected)stop.disabled=false}
      };
      msg(message,`제${round}차 과제물 검사 QR을 열었습니다.`,true);await load();
    }catch(e){if(valid())msg(message,e?.message||'QR 생성 실패')}
    finally{busy=false;if(btn.isConnected)btn.disabled=false}
  }
  $('#roundHwRefresh').onclick=load;
  await load();
  if(valid()){clearInterval(homeworkQrTimer);homeworkQrTimer=setInterval(()=>{if(valid()&&!busy&&!document.hidden){void refreshRoundQR();if(++tick%5===0)void load()}},1000)}
}
async function renderTeacherLargeHomework(){
  clearInterval(homeworkQrTimer);homeworkQrTimer=null;const pane=$('#thomework'),sem=selectedSemester(),key=teacherCourse,sl=course(key).slot;pane.innerHTML=`<div class="card bigqr"><div class="row"><div><h3 class="section-title">${esc(courseLabel(teacherCourse))} 기말 과제 제출 QR</h3><div class="muted">기말고사 당일 한 번 사용 · 학생별 1회만 인정 · 여러 학생 동시 인증 가능</div></div><div><button id="startDynQR" class="primary">과제 QR 시작</button> <button id="stopDynQR" class="danger">QR 종료</button></div></div><div class="notice" style="margin-top:10px">학생은 퇴실하면서 실물 과제를 교수님께 제출한 직후 교수님 휴대폰의 QR을 찍습니다. 교수자와 조교는 같은 시점의 QR을 공유하며 QR은 15초마다 자동 갱신됩니다. 종료 또는 재개 시 이전 QR은 무효입니다. 학생 휴대폰은 미리 해당 과목에 로그인해 두는 것이 좋습니다.</div><div id="dynStatus" class="q"><b>상태 확인 중…</b></div><div id="dynQR" class="qrbox"></div><div id="dynMsg" class="muted" style="margin-top:8px"></div><div id="largeRecentHw" class="q"></div></div>`;
  let shownUrl='',updating=false,changing=false,revision=0,largeBaseUrl=null,recentTick=0;const recent=$('#largeRecentHw');const valid=()=>recent?.isConnected&&teacherCourse===key&&Number(selectedSemester()?.id)===Number(sem.id)&&currentTeacherTab==='homework';
  const update=async()=>{
    if(!valid()||updating||changing)return;updating=true;const rev=revision;
    try{
      const {data,error}=await sb.rpc('lg_get_homework_qr',{p_semester_id:sem.id,p_slot:sl});
      if(!valid()||rev!==revision)return;
      if(++recentTick%5===1)void refreshRecentHomework(recent,sl,sem.id);
      const box=$('#dynQR');
      if(error){box.replaceChildren();shownUrl='';msg($('#dynMsg'),'QR 갱신 실패 · 잠시 후 다시 시도합니다.');return;}
      $('#dynStatus').innerHTML=`<b>${data?.active?'QR 작동 중':'QR 꺼짐'} · 제출 확인 ${data?.confirmed||0}/${data?.total||0}명</b>`;
      if(data?.active&&data.token){
        if(!largeBaseUrl)largeBaseUrl=(await makeSemesterStudentUrl(sem.id,key)).href;
        if(!valid()||rev!==revision)return;
        const url=new URL(largeBaseUrl);url.searchParams.set('hwtoken',data.token);
        if(shownUrl!==url.href){drawClearHomeworkQR(box,url.href);shownUrl=url.href;}
        $('#dynMsg').textContent='15초마다 자동 갱신 · 현재 QR을 카메라로 직접 인식';$('#dynMsg').className='ok';
      }else{shownUrl='';$('#dynMsg').textContent='';box.innerHTML='<div class="muted">[과제 QR 시작]을 누르면 이곳에 큰 QR이 표시됩니다.</div>';}
    }catch(e){if(valid()&&rev===revision){$('#dynQR').replaceChildren();shownUrl='';msg($('#dynMsg'),e?.message||'QR 갱신 실패');}}
    finally{updating=false;}
  };
  $('#startDynQR').onclick=async()=>{if(changing)return;changing=true;revision++;try{const {error}=await sb.rpc('lg_start_homework_session',{p_semester_id:sem.id,p_slot:sl});if(error&&valid())msg($('#dynMsg'),error.message);}finally{changing=false;}if(valid())void update();};
  $('#stopDynQR').onclick=async()=>{if(changing||!confirm('과제 QR을 종료할까요? 종료 즉시 기존 QR은 사용할 수 없습니다.'))return;changing=true;revision++;try{const {error}=await sb.rpc('lg_stop_homework_session',{p_semester_id:sem.id,p_slot:sl});if(!valid())return;if(error)msg($('#dynMsg'),error.message);else{$('#dynQR').replaceChildren();shownUrl='';}}finally{changing=false;}if(valid())void update();};
  await update();if(valid())homeworkQrTimer=setInterval(()=>{if(!document.hidden)void update()},1000);
}

async function renderTeacherPledge(){
  const pane=$('#tpledge');if(!pane)return;if(isChinese(teacherCourse)){pane.innerHTML='';return}
  const sem=selectedSemester(),sl=course(teacherCourse).slot;
  pane.innerHTML='<div class="card">각서 불러오는 중…</div>';
  const [{data:pledges,error:pe},{data:roster,error:re}]=await Promise.all([
    sb.from('lg_pledges').select('version,content,is_open,updated_at').eq('semester_id',sem.id).eq('slot',sl).order('version',{ascending:false}).limit(1),
    sb.from('lg_students').select('id,student_no,name').eq('semester_id',sem.id).eq('slot',sl).order('student_no')
  ]);
  if(pe||re){pane.innerHTML=`<div class="card bad">${esc(pe?.message||re?.message||'각서를 불러오지 못했습니다.')}</div>`;return}
  const cur=(pledges||[])[0]||{version:0,content:'',is_open:false};let sigs=[];
  if(cur.version>0){const r=await sb.from('lg_pledge_signatures').select('student_id,version,signature_data,confirmed_at').eq('semester_id',sem.id).eq('slot',sl).eq('version',cur.version);if(r.error){pane.innerHTML=`<div class="card bad">${esc(r.error.message)}</div>`;return}sigs=r.data||[]}
  const sm=new Map(sigs.map(x=>[x.student_id,x])),confirmed=sigs.length,total=(roster||[]).length;
  pane.innerHTML=`<div class="card"><div class="row"><div><h3 class="section-title">${esc(courseLabel(teacherCourse))} 각서</h3><div class="muted">교수자가 내용을 입력해 공개하면 학생이 휴대폰에서 읽고 손가락 서명 후 확인합니다. 내용을 바꾸면 새 버전이 되어 학생이 다시 서명해야 합니다.</div></div><span class="badge">현재 버전 ${cur.version||'-'}</span></div><label style="display:block;margin-top:12px">각서 내용<textarea id="pledgeContent" placeholder="학생들에게 확인받을 각서 내용을 입력하세요.">${esc(cur.content||'')}</textarea></label><label class="q" style="display:flex;gap:8px;align-items:center"><input id="pledgeOpen" type="checkbox" style="width:auto;min-height:auto" ${cur.is_open?'checked':''}> 학생에게 공개</label><div class="row"><button id="savePledge" class="primary">각서 저장</button><button id="downloadPledgeCsv">확인현황 CSV</button></div><div id="pledgeTeacherMsg" class="muted" style="margin-top:8px"></div></div><div class="card"><div class="row"><h3 class="section-title">확인 현황</h3><b>${confirmed}/${total}명 완료</b></div><div class="tablewrap"><table style="min-width:720px"><thead><tr><th>학번</th><th>이름</th><th>상태</th><th>확인시각</th><th>서명</th></tr></thead><tbody>${(roster||[]).map(st=>{const x=sm.get(st.id);return `<tr><td>${esc(st.student_no||'-')}</td><td>${esc(st.name)}</td><td>${x?'<span class="ok">확인완료</span>':'-'}</td><td>${x?esc(new Date(x.confirmed_at).toLocaleString()):'-'}</td><td>${x?`<button class="smallbtn" data-sig="${st.id}">서명 보기</button>`:'-'}</td></tr>`}).join('')}</tbody></table></div></div>`;
  $('#savePledge').onclick=async()=>{const content=$('#pledgeContent').value.trim(),isOpen=$('#pledgeOpen').checked;if(isOpen&&!content){msg($('#pledgeTeacherMsg'),'학생에게 공개하려면 각서 내용을 입력하세요.');return}if(cur.content&&content!==cur.content&&!confirm('각서 내용이 변경되었습니다. 저장하면 새 버전이 만들어지고 학생들은 새 각서에 다시 서명해야 합니다. 계속할까요?'))return;const {data,error}=await sb.rpc('lg_save_pledge',{p_semester_id:sem.id,p_slot:sl,p_content:content,p_is_open:isOpen});if(error||!data?.ok){msg($('#pledgeTeacherMsg'),data?.message||error?.message||'저장 실패');return}msg($('#pledgeTeacherMsg'),`각서 버전 ${data.version} 저장 완료`,true);setTimeout(renderTeacherPledge,500)};
  const viewer=document.createElement('div');viewer.className='card hidden';viewer.style.cssText='position:fixed;inset:0;z-index:10000;margin:0;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;padding:16px';const panel=document.createElement('div');panel.style.cssText='background:white;color:#172033;border-radius:14px;padding:16px;width:min(760px,100%);max-height:90vh;overflow:auto';const heading=document.createElement('h3'),info=document.createElement('p'),img=document.createElement('img'),close=document.createElement('button'),status=document.createElement('p');img.style.cssText='display:block;width:100%;height:auto;background:#fff;border:1px solid #98a2b3;border-radius:8px';img.alt='학생 자필 서명';close.textContent='닫기';close.className='primary';close.onclick=()=>{viewer.classList.add('hidden');img.removeAttribute('src')};viewer.onclick=e=>{if(e.target===viewer)close.click()};panel.append(heading,info,img,status,close);viewer.append(panel);pane.append(viewer);
  pane.querySelectorAll('[data-sig]').forEach(b=>b.onclick=()=>{const id=String(b.dataset.sig),x=sigs.find(v=>String(v.student_id)===id),st=(roster||[]).find(v=>String(v.id)===id);heading.textContent=(st?.name||'학생')+' 서명';info.textContent=x?.confirmed_at?new Date(x.confirmed_at).toLocaleString():'';status.textContent='이미지 불러오는 중…';viewer.classList.remove('hidden');img.removeAttribute('src');if(!x?.signature_data||!x.signature_data.startsWith('data:image/png;base64,')){status.textContent='저장된 서명 이미지가 없거나 형식이 올바르지 않습니다.';return}img.onload=()=>{status.textContent='저장된 서명 이미지 · '+img.naturalWidth+' × '+img.naturalHeight};img.onerror=()=>{status.textContent='서명 이미지를 표시하지 못했습니다.'};img.src=x.signature_data});

  $('#downloadPledgeCsv').onclick=()=>{const head=['학번','이름','각서버전','확인여부','확인시각'];const lines=[head.join(','),...(roster||[]).map(st=>{const x=sm.get(st.id);return [st.student_no||'',csvCell(st.name),cur.version||'',x?'Y':'N',x?csvCell(new Date(x.confirmed_at).toLocaleString()):''].join(',')})];const blob=new Blob(['\ufeff'+lines.join('\n')],{type:'text/csv;charset=utf-8'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`${sem.name}_${courseLabel(teacherCourse)}_각서확인현황.csv`;a.click();URL.revokeObjectURL(a.href)};
}

async function renderTeacherGrades(){if(isChinese(teacherCourse))return renderTeacherChineseGrades();return renderTeacherLargeGrades()}
let chineseGradeTimer=null,chineseGradeGeneration=0;
async function renderTeacherChineseGrades(){
 clearTimeout(chineseGradeTimer);const generation=++chineseGradeGeneration;const key=teacherCourse;
  const pane=$('#tgrades'),sem=selectedSemester(),p=cPrefix(teacherCourse);pane.innerHTML='<div class="card">성적 계산 중…</div>';
 const valid=()=>generation===chineseGradeGeneration&&teacherCourse===key&&Number(selectedSemester()?.id)===Number(sem.id)&&currentTeacherTab==='grades'&&!$('#teacherSection').classList.contains('hidden');
 let busy=false,lastSignature='';
 async function refresh(){if(!valid()||busy)return;busy=true;try{
 const stage=document.createElement('div');
  const [{data,error},{data:roster},{data:finalExam,error:finalError}]=await Promise.all([
    sb.rpc(`${p}_teacher_gradebook`,{p_semester_id:sem.id}),
    sb.from(`${p}_students`).select('id,student_no').eq('semester_id',sem.id),
    sb.from(`${p}_final_exam`).select('answer_key').eq('semester_id',sem.id).maybeSingle()
  ]);
  if(!valid())return;
  if(finalError){if(lastSignature)return;pane.innerHTML=`<div class="card bad">${esc(finalError.message)}</div>`;return}
  if(error){if(lastSignature)return;pane.innerHTML=`<div class="card bad">${esc(error.message)}</div>`;return}
  const noMap=new Map((roster||[]).map(x=>[Number(x.id),x.student_no||'']));
  const rows=(data||[]).map(r=>({...r,final_max:finalExam?.answer_key?.length||20,student_no:noMap.get(Number(r.student_id))||''}));
  const avg=k=>rows.length?rows.reduce((s,r)=>s+Number(r[k]||0),0)/rows.length:0;
  stage.innerHTML=`<div class="card"><div class="row"><div><h3 class="section-title">${esc(courseLabel(teacherCourse))} 성적</h3><div class="muted">${key==='chinese2'?'쪽지시험':'듣기'} 30 + 출석 20 + 과제 20 + 기말 30 = 100점</div><div class="muted" style="font-size:11px;margin-top:4px">성적 화면 수정 확인 · 2026-11-17 B</div></div><button id="downloadCsv" class="primary">CSV 내려받기</button></div><div class="grid g4" style="margin-top:12px"><div class="stat"><div class="muted">학생 수</div><div class="n">${rows.length}명</div></div><div class="stat"><div class="muted">총점 평균</div><div class="n">${fmt(avg('total'))}</div></div><div class="stat"><div class="muted">중간 평균</div><div class="n">${fmt(avg('midterm'))}</div></div><div class="stat"><div class="muted">기말 평균</div><div class="n">${fmt(avg('final_score'))}</div></div></div></div><div class="card"><div class="tablewrap"><table><thead><tr><th>학번</th><th>이름</th><th>${key==='chinese2'?'쪽지시험':'듣기'} 원점수</th><th>중간/30</th><th>결석</th><th>지각</th><th>조퇴</th><th>출석/20</th><th>과제</th><th>과제/20</th><th>기말 원점수</th><th>기말/30</th><th>총점/100</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${esc(r.student_no||'-')}</td><td>${esc(r.name)}</td><td>${Number(r.quiz_got)+Math.max(0,Math.round(Number(r.midterm)*Number(r.quiz_max)/30-Number(r.quiz_got)))}/${r.quiz_max}${Number(r.quiz_max)>0&&Math.round(Number(r.midterm)*Number(r.quiz_max)/30-Number(r.quiz_got))>0?` <span style="color:#2563eb;font-weight:800" title="공결 보완 원점수">(+${Math.round(Number(r.midterm)*Number(r.quiz_max)/30-Number(r.quiz_got))})</span>`:""}</td><td>${fmt(r.midterm)}</td><td>${r.absent_periods}</td><td>${r.late_periods}</td><td>${r.early_periods}</td><td>${fmt(r.attendance,3)}</td><td>${r.homework_done}/${r.homework_total}</td><td>${fmt(r.homework_score)}</td><td>${r.final_raw}/${r.final_max}</td><td>${fmt(r.final_score)}</td><td><b>${fmt(r.total)}</b></td></tr>`).join('')}</tbody></table></div></div>`;
  stage.querySelector('#downloadCsv').onclick=()=>downloadChineseCsv(rows,`${sem.name}_${courseLabel(key)}`,key)
  const detail=document.createElement('div');detail.className='card';stage.appendChild(detail);await renderChineseRoundDetails(detail,sem,p,key,rows);
 if(!valid())return;
 if(!detail.querySelector('[data-refresh-round]')&&lastSignature)return;
 const signature=stage.innerHTML;if(signature===lastSignature)return;
 const selected=pane.querySelector('[data-round-student]')?.dataset.studentId;const scrolls=[...pane.querySelectorAll('.tablewrap')].map(x=>[x.scrollLeft,x.scrollTop]);const y=window.scrollY;
 pane.replaceChildren(...stage.childNodes);lastSignature=signature;
 if(selected){const btn=[...pane.querySelectorAll('[data-round-student-id]')].find(x=>x.dataset.studentKey===selected);if(btn)btn.click();}
 pane.querySelectorAll('.tablewrap').forEach((x,i)=>{if(scrolls[i]){x.scrollLeft=scrolls[i][0];x.scrollTop=scrolls[i][1]}});window.scrollTo(window.scrollX,y);
 const button=pane.querySelector('[data-refresh-round]');if(button)button.onclick=()=>refresh();
 }catch(e){console.error(e);if(valid()&&!lastSignature)pane.innerHTML='<div class="card bad">'+esc(e.message||String(e))+'</div>';}finally{busy=false;}
 }
 async function tick(){if(!valid())return;if(!document.hidden)await refresh();if(valid())chineseGradeTimer=setTimeout(tick,5000);}
 await tick();
}

async function renderChineseRoundDetails(box,sem,p,key,rows){
 box.innerHTML='<h3>'+quizLabel(key)+'·과제물 차수별 상세</h3><div>불러오는 중…</div>';
 try{
 const qres=await sb.from(p+'_quizzes').select('id,round,answer_key,is_closed,counted,closed_at').eq('semester_id',sem.id).order('round');
 if(qres.error)throw qres.error;
 const qs=qres.data||[];
 const all=async(table,cols,filter)=>{let out=[];for(let i=0;;i+=500){let req=sb.from(table).select(cols).eq('semester_id',sem.id);if(filter)req=filter(req);const r=await req.order('student_id').order(table.includes('attendance')?'week':'quiz_id').order(table.includes('attendance')?'period':'student_id').range(i,i+499);if(r.error)throw r.error;out.push(...r.data);if(r.data.length<500)return out;}};
 const [subs,att,manual,hw]=await Promise.all([all(p+'_quiz_submissions','student_id,quiz_id,score'),all(p+'_attendance_records','student_id,week,excused,start_checked_at'),p==='c1'?all('c1_quiz_manual_grades','student_id,quiz_id,score'):[],sb.rpc('sm_teacher_round_detail',{p_course:key,p_semester_id:sem.id})]);
 if(hw.error)throw hw.error;
 const map=a=>new Map(a.map(x=>[x.student_id+':'+x.quiz_id,x]));
 const sm=map(subs),mm=map(manual),hm=map(hw.data||[]);
 const dates=new Map(),ex=new Set();
 for(const a of att){if(a.excused)ex.add(a.student_id+':'+a.week);if(a.start_checked_at){const d=new Date(a.start_checked_at).toLocaleDateString('sv-SE',{timeZone:'Asia/Seoul'});const m=dates.get(a.week)||new Map();m.set(d,(m.get(d)||0)+1);dates.set(a.week,m)}}
 const dayWeeks=new Map();for(const [w,m] of dates){const d=[...m].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))[0][0];dayWeeks.set(d,[...(dayWeeks.get(d)||[]),w])}
 const cell=(r,q)=>{const k=r.student_id+':'+q.id,m=mm.get(k),a=sm.get(k),h=hm.get(k),n=q.answer_key.length,score=m?.score??a?.score;const d=q.closed_at?new Date(q.closed_at).toLocaleDateString('sv-SE',{timeZone:'Asia/Seoul'}):'';const exc=!m&&!a&&(dayWeeks.get(d)||[]).some(w=>ex.has(r.student_id+':'+w));return {score:!q.is_closed?'—':score!=null?score+'/'+n+(m?' (수동)':''):exc?'공결 (0/'+n+')':'미응시 (0/'+n+')',color:!q.is_closed?'#777':score==null?'#dc2626':Number(score)===n?'#15803d':'inherit',hw:!q.is_closed||!q.counted?'—':h?.recognition_source==='perfect'?'자동 제출':h?.recognition_source==='qr'?'QR 제출':h?.recognition_source==='legacy'?'기존 인정':'미제출'}};
 const bonus=r=>Math.max(0,Math.round(Number(r.midterm)*Number(r.quiz_max)/30-Number(r.quiz_got)));
 const summary=r=>'<td>'+r.quiz_got+'/'+r.quiz_max+'</td><td style="color:#2563eb">+'+bonus(r)+'</td><td>'+(Number(r.quiz_got)+bonus(r))+'/'+r.quiz_max+'</td><td>'+fmt(r.midterm)+'</td><td>'+r.homework_done+'/'+r.homework_total+'</td>';
 const hwText=h=>'<span style="color:'+(h==='미제출'?'#dc2626':h==='—'?'#777':'#15803d')+'">'+esc(h)+'</span>';
 box.innerHTML='<div class="row"><h3>'+quizLabel(key)+'·과제물 차수별 상세</h3><button data-refresh-round>새로고침</button></div><div class="muted">5초마다 자동 확인 · 공결 보완은 학기당 1회 · 이름을 누르면 상세 산출 근거 표시 · 미반영 회차는 과제 대상 제외</div><div data-round-student></div><div class="tablewrap" style="overflow-x:auto"><table><thead><tr><th rowspan="2">학번</th><th rowspan="2">이름</th>'+qs.map(q=>'<th colspan="2">'+q.round+'차'+(q.counted?'':' (미반영)')+'</th>').join('')+'<th rowspan="2">원점수</th><th rowspan="2">공결 보완</th><th rowspan="2">최종</th><th rowspan="2">중간/30</th><th rowspan="2">과제 합계</th></tr><tr>'+qs.map(()=>'<th>점수</th><th>과제</th>').join('')+'</tr></thead><tbody>'+rows.map((r,i)=>'<tr><td>'+esc(r.student_no)+'</td><td><button data-round-student-id="'+i+'" data-student-key="'+r.student_id+'">'+esc(r.name)+'</button></td>'+qs.map(q=>{const c=cell(r,q);return '<td style="white-space:nowrap;color:'+c.color+'">'+esc(c.score)+'</td><td style="white-space:nowrap">'+hwText(c.hw)+'</td>'}).join('')+summary(r)+'</tr>').join('')+'</tbody></table></div>';
 box.querySelector('[data-refresh-round]').onclick=()=>renderTeacherChineseGrades();
 box.querySelectorAll('[data-round-student-id]').forEach(b=>b.onclick=()=>{const r=rows[Number(b.dataset.roundStudentId)],n=qs.filter(q=>q.counted).length;box.querySelector('[data-round-student]').dataset.studentId=String(r.student_id);box.querySelector('[data-round-student]').innerHTML='<div class="notice"><b>'+esc(r.name)+' 상세</b><table><thead><tr><th>차수</th><th>점수</th><th>과제</th></tr></thead><tbody>'+qs.map(q=>{const c=cell(r,q);return '<tr><td>'+q.round+'차</td><td style="color:'+c.color+'">'+esc(c.score)+'</td><td>'+hwText(c.hw)+'</td></tr>'}).join('')+'</tbody></table>원점수 '+r.quiz_got+'/'+r.quiz_max+' · 평균 '+r.quiz_got+' ÷ '+n+' = '+(n?fmt(Number(r.quiz_got)/n,3):'—')+' · <b style="color:#2563eb">공결 보완 +'+bonus(r)+' (최대 1회)</b> · 최종 '+(Number(r.quiz_got)+bonus(r))+'/'+r.quiz_max+' · 중간 '+fmt(r.midterm)+'/30 · 과제 '+r.homework_done+'/'+r.homework_total+'</div>'});
 }catch(e){box.innerHTML='<h3>'+quizLabel(key)+'·과제물 차수별 상세</h3><div class="bad">'+esc(e.message||String(e))+'</div>'}
}

function downloadChineseCsv(rows,name,key=teacherCourse){const label=key==='chinese2'?'쪽지시험':'듣기';const head=['학번','이름',label+'원점수',label+'만점','중간30','결석교시','지각','조퇴','출석20','과제완료','과제전체','과제20','기말원점수','기말만점','기말30','총점100'];const lines=[head.join(','),...rows.map(r=>[r.student_no||'',csvCell(r.name),r.quiz_got,r.quiz_max,fmt(r.midterm),r.absent_periods,r.late_periods,r.early_periods,fmt(r.attendance,3),r.homework_done,r.homework_total,fmt(r.homework_score),r.final_raw,r.final_max||20,fmt(r.final_score),fmt(r.total)].join(','))];saveCsv(lines,name)}

// Shared teacher-only essay viewer for the final exam and gradebook.
var gradeAnswerPopup=null,gradeAnswerDialog=null;
function closeGradeOriginalAnswer(){
  if(gradeAnswerPopup&&!gradeAnswerPopup.closed)gradeAnswerPopup.close();
  gradeAnswerPopup=null;
  if(gradeAnswerDialog){gradeAnswerDialog.close();gradeAnswerDialog.remove();gradeAnswerDialog=null}
}
function gradeObject(value){
  if(typeof value==='string'){try{value=JSON.parse(value)}catch(e){return {}}}
  return value&&typeof value==='object'&&!Array.isArray(value)?value:{};
}
function gradeNumber(value){return value==null||value===''||!Number.isFinite(Number(value))?null:Number(value)}
function gradeQuestionResult(feedback,id,index){
  const qs=feedback.questions;
  return gradeObject(Array.isArray(qs)?qs.find(x=>String(x?.id??x?.question_id)===id)||qs[index]:gradeObject(qs)[id]);
}
function gradeItemRows(question,result){
  const criteria=String(question?.criteria||'');
  const rubric=[...criteria.matchAll(/^\s*(?:\*\*)?(\d+)\.\s*([^\n]+?)\s*\((\d+(?:\.\d+)?)점\)\s*(?:\*\*)?\s*$/gm)].map(m=>({item:Number(m[1]),label:m[2].trim(),max:Number(m[3])}));
  const stored=Array.isArray(result.item_scores)?result.item_scores:[];
  const legacy=String(result.comment||'').match(/(\d+)\s*항목\s*순서별\s*점수\s*:\s*([0-9.,\s]+)(?=\.\s*[^0-9\s]|$)/);
  let legacyScores=[];
  if(legacy){const vals=legacy[2].replace(/\.\s*$/,'').split(',').map(x=>gradeNumber(x.trim()));if(vals.length===Number(legacy[1])&&vals.every(x=>x!==null)&&vals.length===rubric.length&&vals.every((x,i)=>x>=0&&x<=rubric[i].max)&&Math.abs(vals.reduce((a,b)=>a+b,0)-Number(result.score))<0.001)legacyScores=vals}
  if(!rubric.length&&!stored.length)return [];
  const keys=rubric.length?rubric:stored.map((x,i)=>({item:Number(x.item)||i+1,label:'항목 '+(Number(x.item)||i+1),max:gradeNumber(x.max_score)}));
  return keys.map((r,i)=>{const entry=stored.find(x=>Number(x.item)===r.item);return {...r,score:gradeNumber(entry?.score)??legacyScores[i]??null,max:gradeNumber(entry?.max_score)??r.max,comment:entry?.comment||entry?.reason||''}});
}
function gradeAnswerSegments(raw,matches){
  const colors=new Uint8Array(raw.length);
  for(const match of Array.isArray(matches)?matches:[]){
    if(typeof match?.text!=='string'||!match.text||!['exact','semantic'].includes(match.kind))continue;
    const level=match.kind==='exact'?2:1;
    const mark=(at,n)=>{for(let j=at;j<at+n;j++)colors[j]=Math.max(colors[j],level)};
    let found=false;
    for(let at=raw.indexOf(match.text);at>=0;at=raw.indexOf(match.text,at+match.text.length)){mark(at,match.text.length);found=true}
    // The stored semantic quote can contain a spelling variant; only match an unambiguous known equivalent.
    if(!found&&level===1){
      const alt=match.text.replace(/기울여야/g,'기울어야');
      if(alt!==match.text){const at=raw.indexOf(alt);if(at>=0&&raw.indexOf(alt,at+alt.length)<0)mark(at,alt.length)}
    }
  }
  const parts=[];
  for(let i=0;i<raw.length;){let j=i+1;while(j<raw.length&&colors[j]===colors[i])j++;parts.push({text:raw.slice(i,j),color:colors[i]===2?'#dc2626':colors[i]===1?'#2563eb':'#000000'});i=j}
  return parts;
}
async function openGradeOriginalAnswer(row,sem,slot,courseName,refresh=renderTeacherLargeGrades){
  closeGradeOriginalAnswer();
  if(!['large1','large2'].includes(slot)||!row.final_submitted)return;
  let popup=null;
  try{popup=window.open('','_blank','popup,width=980,height=850,resizable=yes,scrollbars=yes')}catch(e){}
  let doc,root,alive;
  if(popup){
    gradeAnswerPopup=popup;popup.opener=null;doc=popup.document;
    doc.title='기말고사 답안 열람·채점 결과';doc.documentElement.lang='ko';doc.body.replaceChildren();
    root=doc.createElement('main');doc.body.append(root);
    doc.body.style.cssText='margin:0;background:#f6f7fb;color:#000;font:16px/1.65 system-ui,sans-serif';
    root.style.cssText='max-width:920px;margin:auto;padding:20px';
    alive=()=>gradeAnswerPopup===popup&&!popup.closed;
  }else{
    doc=document;const dialog=doc.createElement('dialog');gradeAnswerDialog=dialog;
    dialog.style.cssText='width:min(940px,92vw);max-height:88vh;overflow:auto;border:1px solid #dde2ea;border-radius:14px;background:#fff;color:#000;padding:20px';
    root=doc.createElement('div');dialog.append(root);doc.body.append(dialog);
    dialog.addEventListener('close',()=>{if(gradeAnswerDialog===dialog)gradeAnswerDialog=null;dialog.remove()},{once:true});dialog.showModal();
    alive=()=>gradeAnswerDialog===dialog&&dialog.open;
  }
  const add=(tag,value,parent=root)=>{const el=doc.createElement(tag);el.textContent=String(value??'');el.style.fontWeight='400';parent.append(el);return el};
  const close=add('button','닫기');close.type='button';close.style.cssText='float:right;padding:8px 16px;cursor:pointer;font-weight:400';close.onclick=closeGradeOriginalAnswer;
  add('h2','기말고사 원본 답안지');
  add('p',sem.name+' · '+courseName+' · 학번 '+(row.student_no||'-')+' · '+row.name);
  const status=add('p','서버에서 답안 및 채점 기록 확인 중…');status.setAttribute('role','status');
  try{
    const [f,q]=await Promise.all([
      sb.from('lg_final_submissions').select('answers,submitted_at,ai_score,teacher_score,ai_feedback,graded_at').eq('semester_id',sem.id).eq('slot',slot).eq('student_id',row.student_id).eq('is_submitted',true).maybeSingle(),
      sb.from('lg_final_exam').select('questions').eq('semester_id',sem.id).eq('slot',slot).maybeSingle()
    ]);
    if(!alive())return;
    if(f.error){status.textContent='답안 조회 실패: '+f.error.message;return}
    if(!f.data){status.textContent='최종 제출된 답안이 없습니다.';return}
    const answers=gradeObject(f.data.answers),feedback=gradeObject(f.data.ai_feedback);
    const ai=gradeNumber(f.data.ai_score),teacher=gradeNumber(f.data.teacher_score);
    const graded=ai!==null||teacher!==null;
    status.textContent='제출: '+fmtDT(f.data.submitted_at)+(graded?' · 채점 완료':'');
    const questions=Array.isArray(q.data?.questions)?q.data.questions:[];
    if(graded){
      const legend=add('p','');
      add('span','빨간색: 모범답안 일치',legend).style.color='#dc2626';
      add('span',' · 파란색: 의미 일치',legend).style.color='#2563eb';
      add('span',' · 검은색: 그 외 원문',legend).style.color='#000000';
    }
    if(q.error||!questions.length)add('p','문제 목록을 확인하지 못했습니다. 저장된 답안은 그대로 표시합니다.');
    const seen=new Set();
    const section=(question,index,id,value,exists)=>{
      const result=graded?gradeQuestionResult(feedback,id,index):{};
      const score=gradeNumber(result.score),max=gradeNumber(question?.max_score);
      const card=add('section','');card.style.cssText='margin:14px 0;padding:16px;border:1px solid #dde2ea;border-radius:12px;background:#fff;color:#000;font-weight:400';
      const title=question?'제'+(index+1)+'문제':'저장된 답안 · '+id;
      add('h3',title+(graded?' · '+(score===null?'미기록':fmt(score))+' / '+(max===null?'미기록':fmt(max))+'점':'') ,card);
      if(question?.prompt){const prompt=add('div',question.prompt,card);prompt.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;font-weight:400'}
      add('h4','학생 원본 답안',card);
      const raw=exists?(typeof value==='string'?visibleEssayAnswer(value):JSON.stringify(value,null,2)):'(저장된 답안 없음)';
      const pre=add('pre','',card);pre.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;font-weight:400;color:#000;margin:0';
      for(const part of gradeAnswerSegments(raw||'',graded?result.matches:[])){const span=add('span',part.text,pre);span.style.color=part.color;span.style.fontWeight='400'}
      if(!graded)return;
      const items=gradeItemRows(question,result);
      if(items.length&&(items.some(x=>x.score!==null)||index===0)){
        add('h4','세부 항목별 획득 점수 / 배점',card);
        const table=add('table','',card);table.style.cssText='width:100%;min-width:0;border-collapse:collapse;font-size:14px;font-weight:400';
        const header=add('tr','',table);['항목','획득 / 배점','감점'].forEach(x=>{const cell=add('td',x,header);cell.style.cssText='border-bottom:1px solid #ccc;padding:6px;text-align:left;font-weight:400'});
        for(const item of items){const tr=add('tr','',table);const earned=item.score===null?'미기록':fmt(item.score),cap=item.max===null?'미기록':fmt(item.max);[item.item+'. '+item.label,earned+' / '+cap,item.score===null||item.max===null?'-':fmt(item.max-item.score)].forEach(x=>{const cell=add('td',x,tr);cell.style.cssText='border-bottom:1px solid #eee;padding:6px;text-align:left;font-weight:400'});if(item.comment){const tr2=add('tr','',table);const td=add('td',item.comment,tr2);td.colSpan=3}}
      }
      add('h4','채점 근거 및 감점 사유',card);
      const comment=add('div',result.comment||result.reason||'저장된 문항별 채점 근거가 없습니다.',card);comment.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;font-weight:400';
      if(score!==null&&max!==null)add('p','문항 감점: '+fmt(max-score)+'점',card);
    };
    questions.forEach((question,i)=>{const id=String(question.id);seen.add(id);section(question,i,id,answers[id],Object.prototype.hasOwnProperty.call(answers,id))});
    Object.entries(answers).forEach(([id,value])=>{if(!seen.has(id))section(null,-1,id,value,true)});
    if(!questions.length&&!Object.keys(answers).length)add('p','저장된 답안 내용이 없습니다.');
    if(!graded)return;
    const footer=add('section','');footer.style.cssText='margin:14px 0;padding:16px;border:1px solid #dde2ea;border-radius:12px;background:#fff;font-weight:400';
    add('h3','총점 및 교수자 점수 정정',footer);
    add('p','AI 채점 총점: '+(ai===null?'미채점':fmt(ai)+' / 30점'),footer);
    const applied=add('p','기말 반영 점수: '+fmt(teacher??ai)+' / 30점',footer);
    const label=add('label','교수자 최종 점수 (0~30점)',footer);
    const input=add('input','',label);input.type='number';input.min='0';input.max='30';input.step='0.25';input.value=String(teacher??ai??'');input.style.cssText='display:block;width:100%;max-width:220px;min-height:40px;margin:6px 0 10px;font-weight:400';
    const save=add('button','점수 정정 저장',footer);save.type='button';save.style.cssText='padding:9px 14px;cursor:pointer;font-weight:400';
    const notice=add('p','',footer);notice.setAttribute('role','status');
    let savedTeacher=teacher;
    save.onclick=async()=>{
      const score=gradeNumber(input.value);
      if(score===null||score<0||score>30||Math.abs(score*4-Math.round(score*4))>1e-7){notice.textContent='0~30점 사이의 0.25점 단위 점수를 입력하세요.';return}
      if(score===(savedTeacher??ai)){notice.textContent='현재 반영 점수와 같습니다. 변경하지 않았습니다.';return}
      if(!window.confirm(row.name+' 학생의 교수자 최종 점수를 '+fmt(score)+'점으로 정정하시겠습니까?'))return;
      save.disabled=true;
      try{
        let req=sb.from('lg_final_submissions').update({teacher_score:score,graded_at:new Date().toISOString()}).eq('semester_id',sem.id).eq('slot',slot).eq('student_id',row.student_id).eq('is_submitted',true);
        req=savedTeacher===null?req.is('teacher_score',null):req.eq('teacher_score',savedTeacher);
        const {data,error}=await req.select('teacher_score,ai_score').maybeSingle();
        if(error||!data||gradeNumber(data.teacher_score)!==score)throw Error(error?.message||'저장 확인 실패 또는 다른 곳에서 점수가 변경됐습니다. 답안 창을 다시 열어 확인하세요.');
        savedTeacher=score;if(alive()){applied.textContent='기말 반영 점수: '+fmt(score)+' / 30점';notice.textContent='교수자 점수 저장 확인 완료.'}
        if(Number(selectedSemester()?.id)===Number(sem.id)&&course(teacherCourse).slot===slot&&['grades','final'].includes(currentTeacherTab))renderTeacherTab(currentTeacherTab);
      }catch(e){if(alive())notice.textContent='점수 저장 실패: '+(e?.message||String(e))}
      finally{if(alive())save.disabled=false}
    };
  }catch(e){if(alive())status.textContent='답안 조회 오류: '+(e?.message||String(e))}
}

async function renderTeacherLargeGrades(){
  const pane=$('#tgrades'),sem=selectedSemester(),sl=course(teacherCourse).slot;pane.innerHTML='<div class="card">성적 계산 중…</div>';
  const [{data,error},{data:roster}]=await Promise.all([
    sb.rpc('lg_teacher_gradebook',{p_semester_id:sem.id,p_slot:sl}),
    sb.from('lg_students').select('id,student_no').eq('semester_id',sem.id).eq('slot',sl)
  ]);
  if(error){pane.innerHTML=`<div class="card bad">${esc(error.message)}</div>`;return}
  const {data:releaseStatus,error:releaseError}=await sb.from('lg_final_exam').select('results_published').eq('semester_id',sem.id).eq('slot',sl).maybeSingle();
  if(releaseError){pane.innerHTML=`<div class="card bad">성적 공개 상태를 확인하지 못했습니다: ${esc(releaseError.message)}</div>`;return}
  const published=releaseStatus?.results_published===true;
  const noMap=new Map((roster||[]).map(x=>[Number(x.id),x.student_no||'']));
  const rows=(data||[]).map(r=>({...r,student_no:noMap.get(Number(r.student_id))||''}));
  const avg=k=>rows.length?rows.reduce((s,r)=>s+Number(r[k]||0),0)/rows.length:0;
  pane.innerHTML=`<div class="card"><div class="row"><div><h3 class="section-title">${esc(courseLabel(teacherCourse))} 성적</h3><div class="muted">중간발표 30 + 출석 20 + 과제 20 + 논술형 기말 30 = 100점</div></div><button id="downloadCsv" class="primary">CSV 내려받기</button></div><div class="grid g4" style="margin-top:12px"><div class="stat"><div class="muted">학생 수</div><div class="n">${rows.length}명</div></div><div class="stat"><div class="muted">총점 평균</div><div class="n">${fmt(avg('total'))}</div></div><div class="stat"><div class="muted">중간 평균</div><div class="n">${fmt(avg('midterm'))}</div></div><div class="stat"><div class="muted">기말 평균</div><div class="n">${fmt(avg('final_score'))}</div></div></div></div><div class="card"><div class="tablewrap"><table><thead><tr><th>학번</th><th>이름</th><th>중간/30</th><th>결석</th><th>지각</th><th>조퇴</th><th>출석/20</th><th>과제/20</th><th>기말 제출</th><th>AI점수</th><th>교수자점수</th><th>기말/30</th><th>총점/100</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${esc(r.student_no||'-')}</td><td>${esc(r.name)}</td><td>${fmt(r.midterm)}</td><td>${r.absent_periods}</td><td>${r.late_periods}</td><td>${r.early_periods}</td><td>${fmt(r.attendance,3)}</td><td>${fmt(r.homework_score)}</td><td>${r.final_submitted?'✅':'-'}</td><td>${r.ai_score??'-'}</td><td>${r.teacher_score??'-'}</td><td>${r.final_submitted?`<button class="smallbtn" style="color:#2563eb;text-decoration:underline" data-grade-essay="${Number(r.student_id)}">${r.ai_score==null&&r.teacher_score==null?"채점 대기":fmt(r.final_score)}</button>`:"-"}</td><td><b>${fmt(r.total)}</b></td></tr>`).join('')}</tbody></table></div></div>`;
  pane.querySelectorAll('[data-grade-essay]').forEach(b=>b.onclick=()=>{
    const row=rows.find(r=>Number(r.student_id)===Number(b.dataset.gradeEssay));
    if(row&&row.final_submitted)openGradeOriginalAnswer(row,sem,sl,courseLabel(teacherCourse));
  });
  const releaseBox=document.createElement('div');
  releaseBox.className='card';
  releaseBox.innerHTML=`<div class="row"><div><h3 class="section-title">기말·최종 성적 학생 공개 설정</h3><div class="muted">출석·과제·중간발표 점수는 계속 확인할 수 있습니다. 채점 점수는 즉시 성적에 반영됩니다. 아래 설정은 학생 공개 여부만 변경합니다.</div><div style="margin-top:8px"><b>${published?'현재 상태: 학생에게 기말·최종 성적 공개 중':'현재 상태: 교수자에게만 기말·최종 성적 표시'}</b></div></div><button id="approveLargeGrades" class="${published?'danger':'primary'}">${published?'공개 취소(비공개 전환)':'학생에게 공개'}</button></div><div id="gradeApprovalMsg" class="muted"></div>`;
  pane.insertBefore(releaseBox,pane.firstChild);
  $('#approveLargeGrades').onclick=async()=>{
    const notice=published?'이미 공개된 기말고사 점수와 최종 총점을 다시 비공개로 전환하시겠습니까?':'AI 제안 점수 및 교수자 점수를 확인하고, 이 강좌 학생 전체에게 기말고사 점수와 최종 총점을 공개하시겠습니까?';
    if(!confirm(notice))return;
    const {data,error}=await sb.rpc('lg_set_results_published',{p_semester_id:sem.id,p_slot:sl,p_published:!published});
    if(error||!data?.ok){msg($('#gradeApprovalMsg'),data?.message||error?.message||'성적 공개 상태 변경 실패');return}
    publishLive(sem.id,sl,'scores');
    if(teacherCourse===sl&&Number(selectedSemester()?.id)===Number(sem.id)&&currentTeacherTab==='grades')renderTeacherLargeGrades();
  };
  $('#downloadCsv').onclick=()=>downloadLargeCsv(rows,`${sem.name}_${courseLabel(teacherCourse)}`)
}
function downloadLargeCsv(rows,name){const head=['학번','이름','중간발표30','결석교시','지각','조퇴','출석20','과제20','기말제출','AI점수','교수자점수','기말30','총점100'];const lines=[head.join(','),...rows.map(r=>[r.student_no||'',csvCell(r.name),fmt(r.midterm),r.absent_periods,r.late_periods,r.early_periods,fmt(r.attendance,3),fmt(r.homework_score),r.final_submitted?'Y':'N',r.ai_score??'',r.teacher_score??'',fmt(r.final_score),fmt(r.total)].join(','))];saveCsv(lines,name)}

function saveCsv(lines,name){const blob=new Blob(['\ufeff'+lines.join('\n')],{type:'text/csv;charset=utf-8'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`${name}_성적.csv`;a.click();URL.revokeObjectURL(a.href)}

// ---------------- 시작 ----------------
(async()=>{
  const u=new URL(location.href),qcourse=u.searchParams.get('course'),entryCode=u.searchParams.get('entry');
  if(COURSES[qcourse])setStudentCourse(qcourse);else setStudentCourse('chinese1');
  await loadPublicInfo();
  if(entryCode){
    const {data,error}=await sb.rpc('sm_get_student_entry_context',{p_code:entryCode});
    if(error||!data?.ok||!COURSES[data.course_key]){
      invalidStudentQr=true;
      $('#loginMsg').textContent=data?.message||error?.message||'QR이 유효하지 않습니다. 교수자에게 다시 요청하세요.';
      $('#loginBtn').disabled=true;
      $('#publicSemesterLabel').textContent='학생접속 QR 확인 실패';
      return;
    }
    studentQrContext=data;studentQrCode=entryCode;
    courseNames[data.course_key]=courseNameFor(data.course_key,data.course_name);
    setStudentCourse(data.course_key);
    const picker=$('#studentCoursePick');if(picker)picker.classList.add('hidden');
    $('#publicSemesterLabel').textContent=`${data.semester_name} · ${courseNameFor(data.course_key,data.course_name)} · QR 학기 자동 지정`;
    $('#loginMsg').textContent=`QR 연결: ${data.semester_name} · ${courseNameFor(data.course_key,data.course_name)} · 학번과 이름을 입력하세요.`;
  }else if(COURSES[qcourse])setStudentCourse(qcourse);
  await restoreStudent(selectedStudentCourse);
  if(!student&&!entryCode&&(u.searchParams.get('hwtoken')||u.searchParams.get('homework_week')||u.searchParams.get('roundqr')))$('#loginMsg').textContent='과제 QR 인증을 위해 먼저 학번과 이름으로 로그인하세요.';
})();
