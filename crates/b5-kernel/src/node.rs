//! Thin Node-API ABI. This module is only built for the opt-in addon.

use crate::classify_command;
use std::{
    ffi::{c_char, c_void},
    ptr,
};

type Handle = *mut c_void;
type Status = i32;
type Callback = unsafe extern "C" fn(Handle, Handle) -> Handle;

unsafe extern "C" {
    fn napi_get_cb_info(
        env: Handle,
        info: Handle,
        argc: *mut usize,
        argv: *mut Handle,
        receiver: *mut Handle,
        data: *mut Handle,
    ) -> Status;
    fn napi_get_value_bool(env: Handle, value: Handle, result: *mut bool) -> Status;
    fn napi_get_value_double(env: Handle, value: Handle, result: *mut f64) -> Status;
    fn napi_create_uint32(env: Handle, input: u32, result: *mut Handle) -> Status;
    fn napi_create_function(
        env: Handle,
        name: *const c_char,
        length: usize,
        callback: Callback,
        data: Handle,
        result: *mut Handle,
    ) -> Status;
    fn napi_set_named_property(
        env: Handle,
        object: Handle,
        name: *const c_char,
        value: Handle,
    ) -> Status;
    fn napi_throw_type_error(env: Handle, code: *const c_char, message: *const c_char) -> Status;
}

unsafe extern "C" fn admit(env: Handle, info: Handle) -> Handle {
    let mut args = [ptr::null_mut(); 3];
    let mut len = args.len();
    let mut has_receipt = false;
    let mut version = 0.0;
    let mut expected = 0.0;
    let mut result = ptr::null_mut();
    // Node owns all handles and the callback info for the duration of this call.
    unsafe {
        if napi_get_cb_info(
            env,
            info,
            &mut len,
            args.as_mut_ptr(),
            ptr::null_mut(),
            ptr::null_mut(),
        ) != 0
            || len != args.len()
            || napi_get_value_bool(env, args[0], &mut has_receipt) != 0
            || napi_get_value_double(env, args[1], &mut version) != 0
            || napi_get_value_double(env, args[2], &mut expected) != 0
        {
            napi_throw_type_error(
                env,
                ptr::null(),
                c"Expected receipt flag and two match versions.".as_ptr(),
            );
            return ptr::null_mut();
        }
        if napi_create_uint32(
            env,
            classify_command(has_receipt, &version, &expected) as u32,
            &mut result,
        ) != 0
        {
            return ptr::null_mut();
        }
    }
    result
}

#[unsafe(no_mangle)]
unsafe extern "C" fn napi_register_module_v1(env: Handle, exports: Handle) -> Handle {
    let mut callback = ptr::null_mut();
    let mut abi = ptr::null_mut();
    // Register within the initialization scope supplied by Node.
    unsafe {
        if napi_create_function(
            env,
            c"admit".as_ptr(),
            5,
            admit,
            ptr::null_mut(),
            &mut callback,
        ) != 0
            || napi_create_uint32(env, 1, &mut abi) != 0
            || napi_set_named_property(env, exports, c"admit".as_ptr(), callback) != 0
            || napi_set_named_property(env, exports, c"abi".as_ptr(), abi) != 0
        {
            return ptr::null_mut();
        }
    }
    exports
}
