CREATE OR REPLACE FUNCTION public.sm_round_homework_qr(p_course text,p_semester_id bigint,p_quiz_id bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_seed uuid; v_token uuid;
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_teacher() THEN RAISE EXCEPTION '교수자 권한이 없습니다.'; END IF;
 SELECT g.token INTO v_seed FROM round_hw_private.gates g WHERE g.course=p_course AND g.semester_id=p_semester_id AND g.quiz_id=p_quiz_id AND g.is_open;
 IF v_seed IS NULL THEN RETURN jsonb_build_object('ok',true,'active',false); END IF;
 v_token:=substr(encode(extensions.hmac('round-hw-v2:'||(floor(extract(epoch from clock_timestamp())/15)::bigint)::text,v_seed::text,'sha256'),'hex'),1,32)::uuid;
 RETURN jsonb_build_object('ok',true,'active',true,'token',v_token,'valid_seconds',15);
END $$;
REVOKE ALL ON FUNCTION public.sm_round_homework_qr(text,bigint,bigint) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.sm_round_homework_qr(text,bigint,bigint) TO authenticated;

CREATE OR REPLACE FUNCTION public.sm_round_homework_gate(p_course text, p_semester_id bigint, p_quiz_id bigint, p_open boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_token uuid; v_expires timestamptz;
BEGIN
 IF NOT public.is_teacher() THEN RAISE EXCEPTION '교수자 권한이 없습니다.'; END IF;
 IF p_course NOT IN ('chinese1','chinese2') THEN RETURN jsonb_build_object('ok',false,'message','잘못된 과목입니다.'); END IF;
 IF NOT p_open THEN UPDATE round_hw_private.gates SET is_open=false WHERE course=p_course AND semester_id=p_semester_id AND quiz_id=p_quiz_id; RETURN jsonb_build_object('ok',true); END IF;
 IF NOT EXISTS(SELECT 1 FROM round_hw_private.status x WHERE x.course=p_course AND x.semester_id=p_semester_id AND x.quiz_id=p_quiz_id) THEN RETURN jsonb_build_object('ok',false,'message','마감된 성적 반영 회차만 검사할 수 있습니다.'); END IF;
 INSERT INTO round_hw_private.gates(course,semester_id,quiz_id,token,expires_at) VALUES(p_course,p_semester_id,p_quiz_id,gen_random_uuid(),'infinity'::timestamptz)
 ON CONFLICT(course,semester_id,quiz_id) DO UPDATE SET token=CASE WHEN round_hw_private.gates.is_open THEN round_hw_private.gates.token ELSE gen_random_uuid() END,is_open=true,expires_at='infinity'::timestamptz
 RETURNING token,expires_at INTO v_token,v_expires;
 RETURN public.sm_round_homework_qr(p_course,p_semester_id,p_quiz_id);
END $function$;

CREATE OR REPLACE FUNCTION public.sm_round_homework_claim(p_course text, p_token uuid, p_quiz_id bigint, p_qr uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_sid bigint;v_sem bigint;v_source text;v_round integer; v_seed uuid;
BEGIN
 SELECT sid,sem INTO v_sid,v_sem FROM round_hw_private.session(p_course,p_token);
 IF v_sid IS NULL THEN RETURN jsonb_build_object('ok',false,'message','로그인이 만료되었습니다.'); END IF;
 SELECT x.recognition_source,x.round INTO v_source,v_round FROM round_hw_private.status x WHERE x.course=p_course AND x.semester_id=v_sem AND x.student_id=v_sid AND x.quiz_id=p_quiz_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'message','해당 학기·과목의 검사 대상 회차가 아닙니다.'); END IF;
 SELECT g.token INTO v_seed FROM round_hw_private.gates g WHERE g.course=p_course AND g.semester_id=v_sem AND g.quiz_id=p_quiz_id AND g.is_open FOR SHARE;
 IF v_seed IS NULL OR p_qr IS DISTINCT FROM substr(encode(extensions.hmac('round-hw-v2:'||(floor(extract(epoch from clock_timestamp())/15)::bigint)::text,v_seed::text,'sha256'),'hex'),1,32)::uuid THEN RETURN jsonb_build_object('ok',false,'message','QR이 만료되었거나 검사 종료 또는 다른 차수입니다. 현재 QR을 다시 찍으세요.'); END IF;
 IF v_source IS NOT NULL THEN RETURN jsonb_build_object('ok',true,'already',true,'round',v_round); END IF;
 INSERT INTO round_hw_private.claims(course,semester_id,student_id,quiz_id,source) VALUES(p_course,v_sem,v_sid,p_quiz_id,'qr') ON CONFLICT DO NOTHING;
 RETURN jsonb_build_object('ok',true,'round',v_round);
END $function$;

CREATE OR REPLACE FUNCTION public.lg_get_homework_qr(p_semester_id bigint, p_slot text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare hs lg_homework_sessions; issued bigint; sig text; token text; cnt int; total int;
begin
  if not is_teacher() then raise exception '교수자 권한이 없습니다.'; end if;
  select * into hs from lg_homework_sessions where semester_id=p_semester_id and slot=p_slot and active=true order by started_at desc limit 1;
  select count(*) into cnt from lg_homework_records where semester_id=p_semester_id and slot=p_slot;
  select count(*) into total from lg_students where semester_id=p_semester_id and slot=p_slot;
  if hs.id is null then return jsonb_build_object('ok',false,'active',false,'confirmed',cnt,'total',total); end if;
  issued:=floor(extract(epoch from clock_timestamp())/15)::bigint;
  sig:=encode(extensions.hmac(hs.id::text||':'||issued::text,hs.secret,'sha256'),'hex');
  token:=hs.id::text||'.'||issued::text||'.'||sig;
  return jsonb_build_object('ok',true,'active',true,'token',token,'valid_seconds',15,'confirmed',cnt,'total',total,'started_at',hs.started_at);
end $function$;

CREATE OR REPLACE FUNCTION public.lg_claim_homework(p_token uuid, p_qr_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare sid bigint; sem bigint; sl text; sess_id uuid; issued bigint; sig text; hs lg_homework_sessions; expected text; now_epoch bigint;
begin
  select ss.student_id,ss.semester_id,ss.slot into sid,sem,sl
  from lg_student_sessions ss join c1_semesters se on se.id=ss.semester_id and (se.is_active or public.sm_qr_student_session_allowed(ss.slot,ss.token,ss.semester_id))
  where ss.token=p_token and ss.expires_at>now() limit 1;
  if sid is null then return jsonb_build_object('ok',false,'message','로그인이 만료되었습니다. 휴대폰에서 먼저 로그인하세요.'); end if;
  begin
    sess_id:=split_part(p_qr_token,'.',1)::uuid;
    issued:=split_part(p_qr_token,'.',2)::bigint;
    sig:=split_part(p_qr_token,'.',3);
  exception when others then
    return jsonb_build_object('ok',false,'message','유효하지 않은 QR입니다.');
  end;
  select * into hs from lg_homework_sessions where id=sess_id and semester_id=sem and slot=sl and active=true FOR SHARE;
  if hs.id is null then return jsonb_build_object('ok',false,'message','과제 QR이 종료되었거나 다른 과목의 QR입니다.'); end if;
  now_epoch:=floor(extract(epoch from clock_timestamp()))::bigint;
  if issued IS DISTINCT FROM floor(extract(epoch from clock_timestamp())/15)::bigint then return jsonb_build_object('ok',false,'message','QR이 만료되었습니다. 현재 과제 QR을 다시 찍으세요.'); end if;
  expected:=encode(extensions.hmac(hs.id::text||':'||issued::text,hs.secret,'sha256'),'hex');
  if sig IS DISTINCT FROM expected then return jsonb_build_object('ok',false,'message','QR 인증값이 올바르지 않습니다.'); end if;
  insert into lg_homework_records(semester_id,slot,student_id,score) values(sem,sl,sid,20) on conflict (semester_id,slot,student_id) do nothing;
  return jsonb_build_object('ok',true,'already',exists(select 1 from lg_homework_records where semester_id=sem and slot=sl and student_id=sid and confirmed_at < now()-interval '1 second'));
end $function$;