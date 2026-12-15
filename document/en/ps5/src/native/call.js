//#region State
const SIZE_ADJUST = ['110%', '111%'];

let adjust_toggle = 0;

function next_size_adjust() {
  adjust_toggle ^= 1;
  return SIZE_ADJUST[adjust_toggle];
}
//#endregion

function arm_stage() {
  const { module, targets, callable } = native_context;
  arw_handoff.properties_context.setLineDash(FAKE_PROPERTIES);
  configure_map_face(arw_handoff.packed_properties);
  target.family = arw_handoff.family_name;
  pack_callback_graph(arw_handoff.backing, arw_handoff.packed_properties, module, callable);
  stage_write64(stage_view, STAGE_K, targets.ap);
}

function trigger_stage() {
  target.sizeAdjust = next_size_adjust();
}

function is_code(value) {
  return (value >= 0x1000000000 && value < 0x1003000000) || (value >= 0x800000000 && value < 0x900000000);
}

//#region Native call
function native_call(address, args, return_offset = RESULT_OFF, rax = null, forced_slot = 0) {
  if (!native_context) throw new Error('native context is not ready');
  if (!arw_handoff) throw new Error('ARW handoff is not ready');
  if (!stage_view) throw new Error('stage is not ready');
  if (!Array.isArray(args)) throw new TypeError('args must be an array');
  if (args.length > 6) throw new RangeError('more than 6 arguments is not supported');

  const offset = to_number(return_offset);
  if (offset % 8 !== 0 || offset < RESULT_OFF || offset + 8 > HEAP_OFFSET) throw new RangeError('invalid return offset');

  const { module, stage, targets, callable } = native_context;
  const snapshot = snapshot_carrier();

  const arm = arm_stage;
  const trigger = trigger_stage;

  const capture_stack = () => {
    let c0 = 0;
    let c1 = 0;
    let rsp = 0;
    for (let pass = 0; pass < 3; ++pass) {
      if (pass < 2) {
        const mark = STAGE_MARK + pass * STAGE_MARK_STRIDE;
        stage_write64(stage_view, mark, 0xffffffffffffffffn);
        stage_write64(stage_view, STAGE_K + 8, stage.backing + mark);
        stage_write64(stage_view, STAGE_K + 16, targets.capture_target);
      } else {
        const l0 = stage_view.getUint32(STAGE_MARK, true);
        const h0 = stage_view.getUint32(STAGE_MARK + 4, true);
        const l1 = stage_view.getUint32(STAGE_MARK + STAGE_MARK_STRIDE, true);
        const h1 = stage_view.getUint32(STAGE_MARK + STAGE_MARK_STRIDE + 4, true);
        c0 = l0 + h0 * 4294967296;
        c1 = l1 + h1 * 4294967296;
        if (!h0) throw new Error('STACK_UNSTABLE_PRE_PIVOT_' + '!h0');
          if( h0 >= 0x80000000) throw new Error('STACK_UNSTABLE_PRE_PIVOT_' + 'h0>=0x80000000');
            if(l0 & 7)throw new Error('STACK_UNSTABLE_PRE_PIVOT_' + 'l0 & 7');
              if(!h1) throw new Error('STACK_UNSTABLE_PRE_PIVOT_' + '!h1');
                if( h1 >= 0x80000000) throw new Error('STACK_UNSTABLE_PRE_PIVOT_' + 'h1>=0x80000000');
                  if(l1 & 7) throw new Error('STACK_UNSTABLE_PRE_PIVOT_' + 'l1 & 7');
                    if( c0 !== c1) throw new Error('STACK_UNSTABLE_PRE_PIVOT_' + '(c1 !=== c0)');
          rsp = c1;
          if(rax === null){
            const calls = [{ address: address, args: args }];
            build_call_sequence(stage, targets, calls, c1, RESULT_OFF);
          } else {
            const calls = [{ rax: rax, address: address, args: args }];
            build_call_sequence(stage, targets, calls, c1, RESULT_OFF);
          }
        }
        target.sizeAdjust = next_size_adjust();
      }
  };

  seed_result(offset);
  
  try {
    let return_slot = forced_slot;
    let restore = 0;
    if (!return_slot) {
      arm();
      const capture = capture_stack();
      restore_carrier(snapshot);
      if (!carrier_matches(snapshot)) throw new Error('CAPTURE_CARRIER_RESTORE');
      flush_beacons();
    }

  } finally {
    disarm_stage();
    restore_carrier(snapshot);
    try {
      arw_handoff.properties_context.setLineDash(DASH);
    } catch (ignore_dash) {}
  }

  if (!carrier_matches(snapshot)) throw new Error('NATIVE_CARRIER_RESTORE');
  if (result_is_seeded(offset)) throw new Error('NATIVE_CHAIN_NOT_EXECUTED');

  const result_lo = stage_view.getUint32(offset, true);
  const result_hi = stage_view.getUint32(offset + 4, true);
  return (BigInt(result_hi) << 32n) | BigInt(result_lo);
}

//#endregion