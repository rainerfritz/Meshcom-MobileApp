// Answers of the node to a text or serial command ("--gateway on", "--BAT 3.91 87", ...). The values go into the ConfigStore.

import ConfigStore from '../../store/ConfStore';

// returns false if the answer is only for the stores and must not show up in the chat
export const applyCmdAnswer = (msg_text_: string): boolean => {
    // Battery values
    let bat_volt_ = 0.0;
    let bat_perc_ = 0.0;

    console.log("CMD Ack received: " + msg_text_);

    // split up to cmd and value
    const cmd_str_arr:string [] = msg_text_.split(" "); 

    // commands from phone we don't show in chat
    let show_msg = true;


    switch (cmd_str_arr[0]){

        case "--gateway": {
            if(cmd_str_arr[1] === "on"){
                ConfigStore.update(s => {s.config.gw_on = true});
            } else {
                ConfigStore.update(s => {s.config.gw_on = false});
            } 
            show_msg = false;
            break;
        }

        case "--bme": {
            if(cmd_str_arr[1] === "on"){
                ConfigStore.update(s => {s.config.bme_on = true});
            } else {
                ConfigStore.update(s => {s.config.bme_on = false});
            } 
            show_msg = false;
            break;
        }

        case "--bmp": {
            if(cmd_str_arr[1] === "on"){
                ConfigStore.update(s => {s.config.bmp_on = true});
            } else {
                ConfigStore.update(s => {s.config.bmp_on = false});
            } 
            show_msg = false;
            break;
        }

        case "--bmx": {
            if(cmd_str_arr[1] === "on"){
                ConfigStore.update(s => {s.config.bmp_on = true});
            } else {
                ConfigStore.update(s => {s.config.bmp_on = false});
                ConfigStore.update(s => {s.config.bme_on = false});
            } 
            show_msg = false;
            break;
        }

        case "--gps": {
            if(cmd_str_arr[1] === "on"){
                ConfigStore.update(s => {s.config.gps_on = true});
            } else {
                ConfigStore.update(s => {s.config.gps_on = false});
            } 
            show_msg = false;
            break;
        }

        case "--display": {
            if(cmd_str_arr[1] === "off"){
                ConfigStore.update(s => {s.config.display_off = true});
            } else {
                ConfigStore.update(s => {s.config.display_off = false});
            } 
            show_msg = false;
            break;
        }

        case "--button": {
            if(cmd_str_arr[1] === "on"){
                ConfigStore.update(s => {s.config.button_on = true});
            } else {
                ConfigStore.update(s => {s.config.button_on = false});
            } 
            show_msg = false;
            break;
        }

        case "--track": {
            if(cmd_str_arr[1] === "on"){
                ConfigStore.update(s => {s.config.track_on = true});
            } else {
                ConfigStore.update(s => {s.config.track_on = false});
            } 
            show_msg = false;
            break;
        }

        case "--BAT": {
            console.log("BAT Info received");
            // —BAT 9.99 999 first value voltag, second percentage

            bat_volt_ = +cmd_str_arr[1];
            bat_perc_ = +cmd_str_arr[2];
            console.log("BAT Volt: " + bat_volt_);
            console.log("BAT: " + bat_perc_ + "%");

            // update config
            ConfigStore.update(s => {
                s.config.bat_volt = bat_volt_;
                s.config.bat_perc = bat_perc_;
            });


            show_msg = false;
            break;
        }

        case "--txpower": {
            const tx_pwr_ = +cmd_str_arr[1];

            if(tx_pwr_ >= 1 && tx_pwr_ <= 30){
                ConfigStore.update(s => {s.config.tx_pwr = tx_pwr_});
            } else {
                console.log("Wrong TX-Pwr Value!");
            }

            show_msg = false;
            break;
        }

        /*case "--atxt": {
            let aprs_cmt = cmd_str_arr[1];
            console.log("-Mhandler APRS Comment: " + aprs_cmt);

            if(aprs_cmt !== "none" && aprs_cmt.length > 0){
                AprsCmtStore.update(s => {s.aprsCmt = aprs_cmt});
            }

            show_msg = false;
            break;
        }*/

        case "--onewire": {
            if(cmd_str_arr[1] === "on"){
                ConfigStore.update(s => {s.config.onewire_on = true});
            } else {
                ConfigStore.update(s => {s.config.onewire_on = false});
            } 
            show_msg = false;
            break;
        }

        case "--lps33": {
            if(cmd_str_arr[1] === "on"){
                ConfigStore.update(s => {s.config.lps33_on = true});
            } else {
                ConfigStore.update(s => {s.config.lps33_on = false});
            } 
            show_msg = false;
            break;
        }

        case "--mesh": {
            if(cmd_str_arr[1] === "on"){
                ConfigStore.update(s => {s.config.mesh_on = true});
            } else {
                ConfigStore.update(s => {s.config.mesh_on = false});
            } 
            show_msg = false;
            break;
        }

        case "--680": {
            if(cmd_str_arr[1] === "on"){
                ConfigStore.update(s => {s.config.bme680_on = true});
            } else {
                ConfigStore.update(s => {s.config.bme680_on = false});
            } 
            show_msg = false;
            break;
        }

        case "--811": {
            if(cmd_str_arr[1] === "on"){
                ConfigStore.update(s => {s.config.mcu811_on = true});
            } else {
                ConfigStore.update(s => {s.config.mcu811_on = false});
            } 
            show_msg = false;
            break;
        }

        case "--utcoff": {
            const utcoff_ = +cmd_str_arr[1];
            console.log("UTC Offset: " + utcoff_);
            if(utcoff_ >= -15 && utcoff_ <= 30){
                ConfigStore.update(s => {s.config.node_utc_offset = utcoff_});
            } else {
                console.log("Wrong UTC Offset Value!");
            }

            show_msg = false;
            break;
        }

        default: console.log("CMD Message Ack not known!");
    }
    return show_msg;
};
