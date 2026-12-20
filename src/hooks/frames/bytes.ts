// Byte <-> string helpers shared by all frame modules and returned by useMSG().

// convert string to ascii (number) array for sending to node
export const convSTRtoARR = (str:string): number[] => {
    const ascii_arr: number[] = [];
    for (let i = 0; i < str.length; i++) {
        ascii_arr[i] = str.charCodeAt(i);
    }
    return ascii_arr;
}

// convert byte array to string
export const convBARRtoStr = (arr: number[]): string => {
    const arr_len = arr.length;
    // bad design to copy the array. change the number arrays above to Uint8array
    const textbuff = new Uint8Array(arr_len);

    for(let i=0; i<arr_len; i++){
        textbuff[i] = arr[i];
    }

    const str_dec = new TextDecoder();
    const dec_txt_msg = str_dec.decode(textbuff);
    return dec_txt_msg;
}
