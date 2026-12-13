use gtk::{ButtonsType, DialogFlags, MessageDialog, MessageType, ResponseType, Window, prelude::*};
use webkit2gtk::{
    PermissionRequestExt, SettingsExt, UserMediaPermissionRequest, UserMediaPermissionRequestExt,
    WebViewExt,
};

pub fn setup(web: &webkit2gtk::WebView, origin: tauri::Url) {
    if let Some(settings) = WebViewExt::settings(web) {
        settings.set_enable_media_stream(true);
        settings.set_enable_webrtc(true);
    }
    web.connect_permission_request(move |web, request| {
        let trusted = web
            .uri()
            .and_then(|uri| tauri::Url::parse(&uri).ok())
            .is_some_and(|url| super::allowed(&url, &origin));
        let Some(media) = request
            .downcast_ref::<UserMediaPermissionRequest>()
            .filter(|_| trusted)
        else {
            request.deny();
            return true;
        };
        let message = match (media.is_for_audio_device(), media.is_for_video_device()) {
            (true, true) => "Permitir que o Lume use o microfone e a câmera?",
            (true, false) => "Permitir que o Lume use o microfone?",
            (false, true) => "Permitir que o Lume use a câmera?",
            _ => {
                request.deny();
                return true;
            }
        };
        let parent = web.toplevel().and_then(|w| w.downcast::<Window>().ok());
        let dialog = MessageDialog::new(
            parent.as_ref(),
            DialogFlags::MODAL | DialogFlags::DESTROY_WITH_PARENT,
            MessageType::Question,
            ButtonsType::YesNo,
            message,
        );
        dialog.set_default_response(ResponseType::No);
        let once = std::cell::Cell::new(Some(request.clone()));
        dialog.connect_response(move |dialog, response| {
            let Some(req) = once.take() else { return };
            if response == ResponseType::Yes {
                req.allow();
            } else {
                req.deny();
            }
            if response != ResponseType::DeleteEvent {
                dialog.close();
            }
        });
        dialog.show_all();
        true
    });
}
